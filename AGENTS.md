# Repository Guide for Antigravity Agents

## Project Vision
**Google for ever** is a cloud-built **open-world street racing, off-road & drift simulator** featuring multi-biome maps:
- **Amazon Rainforest** (lush jungle, dirt trails, mud, off-road)
- **Canada Snow** (alpine snow roads, ice drift, pine forests)
- **Japan Spring** (cherry blossoms, touge mountain passes, street drift)

Target playable client: **browser-based 3D engine (Three.js / Babylon.js)** loading optimized `.glb` cars, rigs, animations, and biome props exported from Blender — because the user's device only has **~0.3 GB free RAM**.

## Environment Constraint: Cloud-Only Blender
**Do NOT install, download, or run Blender locally**, and do not suggest installing the local Blender desktop plugin.

## Architecture
- **GitHub (`sidharthsuraj24-star/Google-for-ever`)**: source of truth for `bpy` scripts, game code, configs, CI, and notebooks.
- **Kaggle Notebooks (`asurajsathyan/google-for-ever-blender-gpu`, GPU T4 ×2 — 30 hrs/week free)**: primary heavy compute runner controlled directly from Antigravity HQ via `scripts/kaggle_hq.py` (`https://www.kaggle.com/mcp` with `KAGGLE_API_TOKEN`) for Cycles `OPTIX`/`CUDA` baking, realistic car animations, high-sample renders, MP4s, and optional AI 3D/texture tools.
- **GitHub Actions (`.github/workflows/render_blender.yml`)**: secondary lightweight CI/syntax check and quick CPU preview renderer.
- **Google Drive (`MyDrive/Google-for-ever/`)**: persistent cloud archive for `.blend`, `.glb`, PBR textures, PNGs, and MP4 renders.

## Rules for Changes
1. Keep Blender Python (`bpy`) scripts compatible with **Blender 4.5 LTS and 5.2+ LTS**.
2. Always use `CYCLES` (never `EEVEE`) for headless cloud rendering.
3. Never commit `.blend`, `.glb`, `.tar.xz`, rendered images, or videos to Git.
4. Never print, log, or commit `KAGGLE_API_TOKEN` or any credential.
5. Do not use `read_factory_settings()`; prefer `blender_utils.reset_scene()`.
