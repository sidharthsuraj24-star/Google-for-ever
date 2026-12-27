# Repository Guide for Antigravity Agents

## Environment Constraint: Cloud-Only Blender
The user has limited local RAM (~0.3 GB free). **Do NOT install, download, or run Blender locally**, and do not suggest installing the local Blender desktop plugin.

All 3D scene building and rendering run **headless in Google Colab** via Cycles GPU (`OPTIX` / `CUDA`).

## Architecture
- **GitHub (`sidharthsuraj24-star/Google-for-ever`)**: source of truth for Python `bpy` scripts, Colab notebooks, configs, and docs.
- **GitHub Actions (`.github/workflows/render_blender.yml`)**: autonomous cloud renderer (`ubuntu-latest`, 4 vCPU / 16 GB RAM, cached Blender 5.2 LTS) triggered directly by Antigravity via `gh workflow run` for fast preview renders, `.glb`, `.blend`, and visual inspection right in chat.
- **Google Colab**: GPU accelerator (`OPTIX` / `CUDA`) for heavy high-sample stills and long MP4 turntable animations (notebook synced from GitHub).
- **Google Drive**: caches the Linux Blender `.tar.xz` (~380 MB) and persists `.blend`, `.glb`, PNG frames, and MP4 renders.

## Rules for Changes
1. Keep Blender Python (`bpy`) scripts compatible with **Blender 4.5 LTS and 5.2+ LTS** (guard optional socket names and denoiser/device settings cleanly).
2. Always use `CYCLES` (never `EEVEE`) for headless Colab rendering.
3. Never commit `.blend`, `.glb`, `.tar.xz`, rendered images, or videos to Git.
4. Keep `notebooks/blender_cloud_render.ipynb` valid nbformat 4.x JSON with inline preview display and a runtime-disconnect reminder.
5. Do not use `read_factory_settings()` in ways that drop configuration unexpectedly; prefer `blender_utils.reset_scene()`.
