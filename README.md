# Google for ever

Cloud-built **open-world street racing, off-road & drift simulator** — featuring multi-biome maps (**Amazon Rainforest**, **Canada Snow**, **Japan Spring**) — built with **Antigravity HQ**, **GitHub**, **Kaggle `2× T4` GPU** (Blender 5.2 LTS headless), and **Google Drive**. Zero local Blender installation required (~0.3 GB free RAM friendly).

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/sidharthsuraj24-star/Google-for-ever/blob/main/notebooks/blender_cloud_render.ipynb)

## Architecture

```
Antigravity HQ (edits bpy scripts, game code & configs)
      │
      ▼
GitHub (sidharthsuraj24-star/Google-for-ever)
      │  synced to runners
      ├──► Kaggle Notebooks (asurajsathyan — 2× NVIDIA T4, 30 hrs/week free)
      │      • scripts/kaggle_hq.py calls Kaggle's official MCP endpoint
      │      • Cycles OPTIX/CUDA baking, car animations, MP4s, .glb & .blend
      │
      ├──► GitHub Actions (.github/workflows/render_blender.yml)
      │      • Unlimited free CPU runner (4 vCPU / 16 GB RAM) for CI & quick previews
      │
      └──► Google Colab (backup GPU notebook synced from GitHub)
      │
      ▼
Google Drive (MyDrive/Google-for-ever/)
  • cache/   → Blender .tar.xz cached once for Colab
  • outputs/ → Preview PNGs, hero renders, MP4 videos, .blend, .glb
```

## Quickstart

### Option A — Antigravity HQ (Autonomous Cloud Renders, Zero Clicks)
Just ask in your Antigravity chat! Antigravity edits `scripts/`, pushes to GitHub, triggers [`.github/workflows/render_blender.yml`](.github/workflows/render_blender.yml) (`ubuntu-latest`, 4 vCPU / 16 GB RAM, cached Blender 5.2 LTS), downloads the rendered PNGs / `.glb` / `.blend`, inspects them, and syncs outputs to Drive.

```bash
gh workflow run render_blender.yml -f mode=preview -f samples=16 -f res_x=640 -f res_y=360
```

### Option B — Google Colab GPU (Heavy High-Sample Stills & MP4 Animations)
1. Click the **Open in Colab** badge above.
2. In Colab, select **Runtime → Change runtime type → T4 GPU** (or L4 / A100 if available) and click **Save**.
3. Run the notebook cells top to bottom:
   - **Step 1:** Mounts Google Drive and clones/pulls this repository.
   - **Step 2:** Checks GPU availability, installs minimal shared libs, downloads & caches official **Blender 5.2 LTS** (with automatic fallback) into Drive, and unpacks it to `/content/blender`.
   - **Step 3:** Renders fast multi-angle previews (`preview_front.png`, `preview_angle.png`, `preview_top.png`) and shows them right in Colab.
   - **Step 4:** Renders your chosen final output (**still** PNG or 360° **turntable** H.264 MP4) plus optional `.blend` and browser-viewable `.glb`, saving everything to Drive.
   - **Step 5 (Optional):** Render any custom `.blend` file you place in Google Drive.
   - **Step 6:** Disconnects the Colab runtime when finished to save GPU quota.

## Repository Layout

| Path | Purpose |
| --- | --- |
| `notebooks/blender_cloud_render.ipynb` | Main Google Colab runner with Drive caching & inline previews |
| `scripts/build_scene.py` | Procedural showcase scene builder (`preview`, `still`, `turntable`) |
| `scripts/blender_utils.py` | Reusable headless Cycles GPU, material, lighting & GLB helpers |
| `config.json` | Default render resolution, sample counts, Blender series & Drive paths |
| `.github/workflows/validate.yml` | Lightweight CI checking Python syntax, JSON config & notebook format |
| `AGENTS.md` | Cloud-only constraints and guidelines for Antigravity agents |

## Customizing Your Scene

Edit `scripts/build_scene.py` (or ask Antigravity to generate a new scene script), push to GitHub, and re-run Step 1 + Step 3/4 in Colab.

You can also run `scripts/build_scene.py` directly from any Linux GPU environment with Blender installed:

```bash
blender --background --python scripts/build_scene.py -- \
  --output-dir ./outputs --mode preview --samples 16 --export-glb --save-blend
```

## Notes

- **Always use Cycles** (`OPTIX` / `CUDA`) in headless Colab — EEVEE requires a display context.
- **Keep binaries out of Git** — `.gitignore` excludes `.blend`, `.glb`, `.tar.xz`, PNGs, and MP4s so the repo stays tiny and fast.
- **Disconnect Colab after rendering** to preserve your free/paid compute units.
