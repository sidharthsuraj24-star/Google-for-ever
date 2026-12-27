"""Headless Blender 5.2 LTS GPU runner for Kaggle (GPU T4 x2).

Clones/pulls sidharthsuraj24-star/Google-for-ever from GitHub, reads
kaggle/job_config.json, installs Blender Linux x64 with Cycles GPU
(OPTIX -> CUDA -> CPU fallback across all visible GPUs), runs the configured
bpy script, encodes MP4 when rendering turntables/animations, and writes all
deliverables to /kaggle/working/outputs/.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

WORK_ROOT = Path("/kaggle/working") if Path("/kaggle/working").exists() else Path.cwd() / "kaggle_work"
TMP_ROOT = Path("/tmp/google_for_ever")
REPO_DIR = TMP_ROOT / "repo"
BLENDER_DIR = TMP_ROOT / "blender"
OUTPUT_DIR = WORK_ROOT / "outputs"

DEFAULT_REPO_URL = "https://github.com/sidharthsuraj24-star/Google-for-ever.git"
DEFAULT_BRANCH = "main"


def run(cmd: list[str], *, check: bool = True, timeout: int | None = None) -> subprocess.CompletedProcess:
    print(f"$ {' '.join(cmd)}", flush=True)
    return subprocess.run(cmd, check=check, timeout=timeout)


def log_gpu_info() -> None:
    print("=== Hardware Check ===", flush=True)
    res = subprocess.run(
        ["nvidia-smi", "--query-gpu=index,name,memory.total", "--format=csv,noheader"],
        capture_output=True,
        text=True,
    )
    if res.returncode == 0 and res.stdout.strip():
        print(res.stdout.strip(), flush=True)
    else:
        print("WARNING: No NVIDIA GPU visible via nvidia-smi; Cycles will fall back to CPU.", flush=True)


def install_system_libs() -> None:
    print("=== Installing headless Blender shared libs ===", flush=True)
    env = os.environ.copy()
    env["DEBIAN_FRONTEND"] = "noninteractive"
    subprocess.run(["apt-get", "-qq", "update"], check=True, env=env)
    subprocess.run(
        [
            "apt-get",
            "-qq",
            "install",
            "-y",
            "libxi6",
            "libxxf86vm1",
            "libxfixes3",
            "libxrender1",
            "libgl1",
            "libxkbcommon0",
            "libsm6",
            "libice6",
            "xz-utils",
            "ffmpeg",
        ],
        check=True,
        env=env,
    )


def sync_repo(repo_url: str, branch: str) -> None:
    TMP_ROOT.mkdir(parents=True, exist_ok=True)
    if REPO_DIR.exists():
        shutil.rmtree(REPO_DIR, ignore_errors=True)
    run(["git", "clone", "--depth", "1", "--branch", branch, repo_url, str(REPO_DIR)])


def find_latest_blender_url(series: str) -> str:
    index_url = f"https://download.blender.org/release/Blender{series}/"
    try:
        html = urllib.request.urlopen(index_url, timeout=20).read().decode("utf-8", errors="ignore")
        matches = re.findall(rf"blender-({re.escape(series)}\.\d+)-linux-x64\.tar\.xz", html)
        if matches:
            latest = sorted(set(matches), key=lambda v: [int(x) for x in v.split(".")])[-1]
            return f"{index_url}blender-{latest}-linux-x64.tar.xz"
    except Exception as exc:
        print(f"Auto-detect skipped for Blender {series}: {exc}", flush=True)
    return ""


def ensure_blender(cfg: dict) -> Path:
    blender_bin = BLENDER_DIR / "blender"
    if blender_bin.exists():
        return blender_bin

    series = cfg.get("blender_series", "5.2")
    candidates = [
        find_latest_blender_url(series),
        cfg.get("blender_fallback_url", ""),
        cfg.get("blender_secondary_fallback_url", ""),
    ]
    candidates = [u for u in candidates if u]
    if not candidates:
        raise RuntimeError("No Blender download URL candidates configured.")

    dl_dir = TMP_ROOT / "dl"
    shutil.rmtree(dl_dir, ignore_errors=True)
    dl_dir.mkdir(parents=True, exist_ok=True)

    archive_path = None
    for url in candidates:
        target = dl_dir / url.split("/")[-1]
        print(f"Downloading Blender: {url}", flush=True)
        res = subprocess.run(["curl", "-fSL", "--retry", "3", "-o", str(target), url])
        if res.returncode == 0 and target.exists() and target.stat().st_size > 100_000_000:
            archive_path = target
            break
        if target.exists():
            target.unlink()

    if archive_path is None:
        raise RuntimeError("Failed to download Blender from all candidate URLs.")

    print(f"Unpacking {archive_path.name} ...", flush=True)
    run(["tar", "-xf", str(archive_path), "-C", str(dl_dir)])
    inner = next(p for p in dl_dir.iterdir() if p.is_dir() and p.name.startswith("blender-"))
    shutil.rmtree(BLENDER_DIR, ignore_errors=True)
    shutil.move(str(inner), str(BLENDER_DIR))
    shutil.rmtree(dl_dir, ignore_errors=True)

    ver = subprocess.run([str(blender_bin), "--version"], capture_output=True, text=True, check=True)
    print(ver.stdout.splitlines()[0], flush=True)
    return blender_bin


def encode_mp4_if_frames(fps: int) -> None:
    frames_dir = OUTPUT_DIR / "frames"
    pngs = sorted(frames_dir.glob("frame_*.png"))
    if not pngs:
        return
    mp4_path = OUTPUT_DIR / "turntable.mp4"
    run(
        [
            "ffmpeg",
            "-y",
            "-framerate",
            str(fps),
            "-i",
            str(frames_dir / "frame_%04d.png"),
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "18",
            str(mp4_path),
        ]
    )
    print(f"Encoded MP4: {mp4_path} ({mp4_path.stat().st_size:,} bytes)", flush=True)


def main() -> None:
    start = time.time()
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    log_gpu_info()

    repo_url = os.environ.get("GFE_REPO_URL", DEFAULT_REPO_URL)
    branch = os.environ.get("GFE_BRANCH", DEFAULT_BRANCH)
    sync_repo(repo_url, branch)

    cfg_path = REPO_DIR / "kaggle" / "job_config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    print("Loaded job_config.json:", json.dumps(cfg, indent=2), flush=True)

    install_system_libs()
    blender_bin = ensure_blender(cfg)

    script_rel = cfg.get("script", "scripts/build_scene.py")
    script_path = REPO_DIR / script_rel
    if not script_path.exists():
        raise FileNotFoundError(f"Script not found in repo: {script_path}")

    cmd = [
        str(blender_bin),
        "--background",
        "--python-exit-code",
        "1",
        "--python",
        str(script_path),
        "--",
        "--output-dir",
        str(OUTPUT_DIR),
        "--mode",
        str(cfg.get("mode", "still")),
        "--samples",
        str(cfg.get("samples", 128)),
        "--res-x",
        str(cfg.get("res_x", 1920)),
        "--res-y",
        str(cfg.get("res_y", 1080)),
        "--frames",
        str(cfg.get("frames", 48)),
        "--fps",
        str(cfg.get("fps", 24)),
        "--device",
        str(cfg.get("device", "AUTO")),
    ]
    if cfg.get("export_glb", True):
        cmd.append("--export-glb")
    if cfg.get("save_blend", True):
        cmd.append("--save-blend")
    cmd.extend(str(a) for a in cfg.get("extra_args", []))

    max_runtime = int(cfg.get("max_runtime_seconds", 3600))
    elapsed = int(time.time() - start)
    remaining = max(120, max_runtime - elapsed)

    print(f"=== Running Blender (timeout={remaining}s) ===", flush=True)
    run(cmd, timeout=remaining)

    if str(cfg.get("mode", "still")) in ("turntable", "animation"):
        encode_mp4_if_frames(int(cfg.get("fps", 24)))

    # Write compact run summary for HQ verification
    files = []
    for p in sorted(OUTPUT_DIR.rglob("*")):
        if p.is_file() and p.parent != OUTPUT_DIR / "frames":
            files.append({"path": str(p.relative_to(OUTPUT_DIR)), "bytes": p.stat().st_size})
    frame_count = len(list((OUTPUT_DIR / "frames").glob("frame_*.png"))) if (OUTPUT_DIR / "frames").exists() else 0
    summary = {
        "status": "ok",
        "elapsed_seconds": round(time.time() - start, 1),
        "mode": cfg.get("mode"),
        "samples": cfg.get("samples"),
        "res": [cfg.get("res_x"), cfg.get("res_y")],
        "frame_count": frame_count,
        "outputs": files,
    }
    (OUTPUT_DIR / "run_summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print("=== Summary ===", flush=True)
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"FATAL: {exc}", file=sys.stderr, flush=True)
        raise
