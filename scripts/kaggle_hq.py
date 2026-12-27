"""Antigravity HQ client for Kaggle's official MCP endpoint (https://www.kaggle.com/mcp).

Authenticates via proxy-safe HTTP Bearer header using KAGGLE_API_TOKEN (never printed).

Commands:
    python3 scripts/kaggle_hq.py quota
    python3 scripts/kaggle_hq.py push [--user asurajsathyan] [--slug google-for-ever-blender-gpu] [--timeout 3600] [--public]
    python3 scripts/kaggle_hq.py status [--user asurajsathyan] [--slug google-for-ever-blender-gpu]
    python3 scripts/kaggle_hq.py outputs [--user asurajsathyan] [--slug google-for-ever-blender-gpu]
    python3 scripts/kaggle_hq.py download --out-dir ./kaggle_outputs [--user asurajsathyan] [--slug google-for-ever-blender-gpu]
    python3 scripts/kaggle_hq.py cancel [--user asurajsathyan] [--slug google-for-ever-blender-gpu]
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

MCP_URL = "https://www.kaggle.com/mcp"
DEFAULT_USER = "asurajsathyan"
DEFAULT_SLUG = "google-for-ever-blender-gpu"
ROOT_DIR = Path(__file__).resolve().parent.parent


def _get_token() -> str:
    token = os.environ.get("KAGGLE_API_TOKEN", "").strip()
    if not token:
        raise SystemExit("ERROR: KAGGLE_API_TOKEN environment variable is not set.")
    return token


def mcp_call(tool_name: str, request_obj: dict) -> dict:
    body = {
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": tool_name,
            "arguments": {"request": request_obj},
        },
    }
    req = urllib.request.Request(
        MCP_URL,
        data=json.dumps(body).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {_get_token()}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
    )
    try:
        raw = urllib.request.urlopen(req, timeout=60).read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise SystemExit(f"HTTP {exc.code} calling {tool_name}: {err_body[:600]}")

    for line in raw.splitlines():
        if line.startswith("data: "):
            envelope = json.loads(line[6:])
            if "error" in envelope:
                raise SystemExit(f"MCP error calling {tool_name}: {envelope['error']}")
            result = envelope.get("result", {})
            if result.get("isError"):
                raise SystemExit(f"Tool error calling {tool_name}: {result}")
            content = result.get("content", [])
            if content and content[0].get("type") == "text":
                txt = content[0]["text"]
                try:
                    return json.loads(txt)
                except json.JSONDecodeError:
                    return {"text": txt}
            return result
    raise SystemExit(f"Unexpected MCP response: {raw[:600]}")


def _fmt_hours(sec_val: str | int | None) -> str:
    if sec_val is None:
        return "?"
    s = int(str(sec_val).rstrip("s"))
    return f"{s / 3600:.2f}h ({s}s)"


def cmd_quota(_args: argparse.Namespace) -> None:
    data = mcp_call("get_accelerator_quota", {})
    gpu = data.get("gpu_quota", {})
    tpu = data.get("tpu_quota", {})
    print(f"Quota refresh (UTC): {data.get('quota_refresh_time')}")
    print(f"GPU used/total:      {_fmt_hours(gpu.get('time_used'))} / {_fmt_hours(gpu.get('total_time_allowed'))}")
    print(f"TPU used/total:      {_fmt_hours(tpu.get('time_used'))} / {_fmt_hours(tpu.get('total_time_allowed'))}")


def cmd_push(args: argparse.Namespace) -> None:
    runner_path = ROOT_DIR / "kaggle" / "blender_gpu_runner.py"
    code = runner_path.read_text(encoding="utf-8")
    payload = {
        "slug": f"{args.user}/{args.slug}",
        "newTitle": args.title,
        "text": code,
        "language": "python",
        "kernelType": "script",
        "isPrivate": not args.public,
        "enableGpu": True,
        "enableTpu": False,
        "enableInternet": True,
        "machineShape": args.machine_shape,
        "kernelExecutionType": "SaveAndRunAll",
        "sessionTimeoutSeconds": args.timeout,
    }
    res = mcp_call("save_notebook", payload)
    print(json.dumps(res, indent=2))


def cmd_status(args: argparse.Namespace) -> None:
    url = f"https://www.kaggle.com/api/v1/kernels/status?userName={args.user}&kernelSlug={args.slug}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {_get_token()}"})
    try:
        raw = urllib.request.urlopen(req, timeout=30).read().decode("utf-8", errors="replace")
        print(raw)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise SystemExit(f"HTTP {exc.code} calling status: {err_body[:400]}")


def cmd_outputs(args: argparse.Namespace) -> None:
    res = mcp_call("list_notebook_session_output", {"userName": args.user, "kernelSlug": args.slug, "pageSize": 100})
    print(json.dumps(res, indent=2))


def cmd_download(args: argparse.Namespace) -> None:
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    res = mcp_call("list_notebook_session_output", {"userName": args.user, "kernelSlug": args.slug, "pageSize": 100})
    files = res.get("files", [])
    if not files:
        print("No output files found.")
        return

    for entry in files:
        name = entry.get("fileName") or entry.get("file_name") or ""
        url = entry.get("url") or ""
        if not name or not url:
            continue
        dest = out_dir / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {name} -> {dest}")
        urllib.request.urlretrieve(url, dest)
        print(f"  OK ({dest.stat().st_size:,} bytes)")

    log_txt = res.get("log")
    if log_txt:
        log_path = out_dir / "kaggle_run.log"
        log_path.write_text(log_txt, encoding="utf-8")
        print(f"Saved run log -> {log_path}")


def cmd_cancel(args: argparse.Namespace) -> None:
    res = mcp_call("cancel_notebook_session", {"userName": args.user, "kernelSlug": args.slug})
    print(json.dumps(res, indent=2))


def main() -> None:
    p = argparse.ArgumentParser(description="Control Kaggle 2x T4 GPU Blender runs from Antigravity HQ.")
    sub = p.add_subparsers(dest="cmd", required=True)

    sp_q = sub.add_parser("quota")
    sp_q.set_defaults(func=cmd_quota)

    for name, func in (
        ("push", cmd_push),
        ("status", cmd_status),
        ("outputs", cmd_outputs),
        ("download", cmd_download),
        ("cancel", cmd_cancel),
    ):
        sp = sub.add_parser(name)
        sp.add_argument("--user", default=DEFAULT_USER)
        sp.add_argument("--slug", default=DEFAULT_SLUG)
        if name == "push":
            sp.add_argument("--title", default="Google-for-ever Blender 5.2 GPU")
            sp.add_argument("--machine-shape", default="NvidiaTeslaT4")
            sp.add_argument("--timeout", type=int, default=3600)
            sp.add_argument("--public", action="store_true")
        if name == "download":
            sp.add_argument("--out-dir", required=True)
        sp.set_defaults(func=func)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
