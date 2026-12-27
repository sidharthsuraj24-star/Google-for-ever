"""Clean-room HQ Blender 5.2 builder for Canada Snow props using real branching conifers,
textured Poly Haven CC0 bark/granite maps (when available in game/textures/snow/), and
alpha-cutout frosted spruce bough sprays.

Exports separate named roots in canada_snow_props.glb:
    AlpinePine, SnowBoulder, TrailPost
"""

from __future__ import annotations

import argparse
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRIPT_DIR)
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from blender_utils import (  # noqa: E402
    configure_cycles,
    create_area_light,
    create_camera,
    parse_script_args,
    reset_scene,
    setup_studio_world,
)

TEX_DIR = os.path.join(REPO_ROOT, "game", "textures", "snow")


def _load_image(filename: str, colorspace: str = "sRGB"):
    path = os.path.join(TEX_DIR, filename)
    if not os.path.exists(path):
        return None
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def _make_textured_mat(name: str, diff_file=None, nor_file=None, fallback_color=(0.5, 0.5, 0.5, 1.0), roughness=0.82, alpha_clip=False, emission_color=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Base Color"].default_value = fallback_color

    if emission_color is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission_color
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    if diff_file:
        img = _load_image(diff_file, "sRGB")
        if img is not None:
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = img
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
            if alpha_clip:
                nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
                if hasattr(mat, "blend_method"):
                    mat.blend_method = "CLIP"
                    mat.alpha_threshold = 0.35

    if nor_file:
        img_n = _load_image(nor_file, "Non-Color")
        if img_n is not None:
            tex_n = nt.nodes.new("ShaderNodeTexImage")
            tex_n.image = img_n
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 0.9
            nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _link(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, parent: bpy.types.Object, smooth=True) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if smooth:
        for poly in obj.data.polygons:
            poly.use_smooth = True
    obj.parent = parent
    return obj


def _make_bough_card(name: str, width: float, length: float, mat: bpy.types.Material, parent: bpy.types.Object, loc, rot) -> bpy.types.Object:
    """Create a gently drooping arched quad strip with clean 0..1 UVs for frosted spruce foliage."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    segs = 3
    rows = []
    for i in range(segs + 1):
        t = i / segs
        y = t * length
        z = -0.22 * length * (t ** 1.6)  # natural snow-weighted droop
        hw = width * 0.5 * (1.0 - 0.12 * t)
        v_l = bm.verts.new((-hw, y, z))
        v_r = bm.verts.new((hw, y, z))
        rows.append((v_l, v_r, t))
    for i in range(segs):
        l0, r0, t0 = rows[i]
        l1, r1, t1 = rows[i + 1]
        f = bm.faces.new((l0, r0, r1, l1))
        f.loops[0][uv_layer].uv = (0.0, t0)
        f.loops[1][uv_layer].uv = (1.0, t0)
        f.loops[2][uv_layer].uv = (1.0, t1)
        f.loops[3][uv_layer].uv = (0.0, t1)
    obj = _link(name, bm, mat, parent, smooth=True)
    obj.location = loc
    obj.rotation_euler = rot
    return obj


def build_alpine_pine() -> bpy.types.Object:
    root = bpy.data.objects.new("AlpinePine", None)
    bpy.context.collection.objects.link(root)

    mat_bark = _make_textured_mat("Mat_SpruceBark", "bark_diff.webp", "bark_nor.webp", (0.14, 0.09, 0.06, 1.0), roughness=0.92)
    mat_bough = _make_textured_mat("Mat_SpruceBough", "pine_bough.png", None, (0.06, 0.22, 0.12, 1.0), roughness=0.72, alpha_clip=True)

    # Tapered organic trunk with cylindrical UVs
    bm_t = bmesh.new()
    uv_l = bm_t.loops.layers.uv.new("UVMap")
    segs, rings = 10, 6
    trunk_h = 7.6
    ring_v = []
    for r_i in range(rings + 1):
        t = r_i / rings
        rad = 0.28 * (1.0 - 0.88 * t)
        z = t * trunk_h
        row = []
        for s_i in range(segs):
            a = (s_i / segs) * math.tau
            row.append(bm_t.verts.new((math.cos(a) * rad, math.sin(a) * rad, z)))
        ring_v.append((row, t))
    for r_i in range(rings):
        a, ta = ring_v[r_i]
        b, tb = ring_v[r_i + 1]
        for s_i in range(segs):
            sn = (s_i + 1) % segs
            f = bm_t.faces.new((a[s_i], a[sn], b[sn], b[s_i]))
            u0, u1 = s_i / segs * 2.0, (s_i + 1) / segs * 2.0
            f.loops[0][uv_l].uv = (u0, ta * 3.0)
            f.loops[1][uv_l].uv = (u1, ta * 3.0)
            f.loops[2][uv_l].uv = (u1, tb * 3.0)
            f.loops[3][uv_l].uv = (u0, tb * 3.0)
    _link("Pine_Trunk", bm_t, mat_bark, root, smooth=True)

    # 12 dense overlapping drooping whorls so there are zero bare trunk gaps
    rng = random.Random(2026)
    whorls = [
        (1.65, 7, 2.75, 2.55, -0.62),
        (2.25, 7, 2.60, 2.45, -0.58),
        (2.85, 7, 2.42, 2.30, -0.54),
        (3.45, 7, 2.22, 2.15, -0.50),
        (4.02, 6, 2.02, 2.00, -0.46),
        (4.56, 6, 1.82, 1.85, -0.42),
        (5.08, 6, 1.62, 1.68, -0.38),
        (5.58, 6, 1.42, 1.50, -0.34),
        (6.05, 5, 1.22, 1.32, -0.28),
        (6.48, 5, 1.02, 1.15, -0.20),
        (6.88, 5, 0.82, 0.96, -0.10),
        (7.24, 4, 0.62, 0.78, 0.08),
    ]
    for w_idx, (z, count, blen, bwid, pitch) in enumerate(whorls):
        twist = w_idx * 0.48
        for i in range(count):
            yaw = twist + (i / count) * math.tau + rng.uniform(-0.14, 0.14)
            _make_bough_card(
                f"Pine_Bough_{w_idx}_{i}",
                bwid * rng.uniform(0.92, 1.08),
                blen * rng.uniform(0.92, 1.08),
                mat_bough,
                root,
                (0.0, 0.0, z + rng.uniform(-0.08, 0.08)),
                (pitch + rng.uniform(-0.08, 0.08), rng.uniform(-0.12, 0.12), yaw),
            )

    # Dense upright crown spire cross-cards
    for i in range(3):
        _make_bough_card(f"Pine_Tip_{i}", 0.78, 1.35, mat_bough, root, (0, 0, 7.15), (math.radians(80), 0, i * math.pi / 3.0))
    return root


def build_snow_boulder() -> bpy.types.Object:
    root = bpy.data.objects.new("SnowBoulder", None)
    bpy.context.collection.objects.link(root)

    mat_rock = _make_textured_mat("Mat_GraniteRock", "rock_diff.webp", "rock_nor.webp", (0.30, 0.34, 0.40, 1.0), roughness=0.86)
    mat_snow = _make_textured_mat("Mat_BoulderSnowCap", "snow_diff.webp", "snow_nor.webp", (0.90, 0.94, 0.98, 1.0), roughness=0.52)

    def displace(v):
        x, y, z = v.co.x, v.co.y, v.co.z
        bump = 1.0 + 0.18 * math.sin(x * 3.1 + y * 2.3) + 0.12 * math.cos(z * 4.4 - x * 1.9) + 0.07 * math.sin(x * 7.2 + z * 6.1)
        return x * 1.42 * bump, y * 1.12 * bump, max(-0.12, (z * 0.78 * bump) + 0.38)

    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    uv_l = bm.loops.layers.uv.new("UVMap")
    for v in bm.verts:
        v.co.x, v.co.y, v.co.z = displace(v)
    for f in bm.faces:
        for lp in f.loops:
            lp[uv_l].uv = (lp.vert.co.x * 0.45 + 0.5, lp.vert.co.y * 0.45 + 0.5)
    _link("Boulder_Rock", bm, mat_rock, root, smooth=True)

    bm_cap = bmesh.new()
    bmesh.ops.create_icosphere(bm_cap, subdivisions=3, radius=1.0)
    uv_c = bm_cap.loops.layers.uv.new("UVMap")
    for v in bm_cap.verts:
        x, y, z = displace(v)
        v.co.x, v.co.y, v.co.z = x * 0.985, y * 0.985, z + 0.04
    bmesh.ops.delete(bm_cap, geom=[v for v in bm_cap.verts if v.co.z < 0.70], context="VERTS")
    for f in bm_cap.faces:
        for lp in f.loops:
            lp[uv_c].uv = (lp.vert.co.x * 0.5 + 0.5, lp.vert.co.y * 0.5 + 0.5)
    _link("Boulder_SnowCap", bm_cap, mat_snow, root, smooth=True)
    return root


def build_trail_post() -> bpy.types.Object:
    root = bpy.data.objects.new("TrailPost", None)
    bpy.context.collection.objects.link(root)

    mat_wood = _make_textured_mat("Mat_PostTimber", "bark_diff.webp", "bark_nor.webp", (0.24, 0.14, 0.08, 1.0), roughness=0.86)
    mat_ref = _make_textured_mat("Mat_TrailReflector", None, None, (1.0, 0.36, 0.08, 1.0), roughness=0.2, emission_color=(1.0, 0.38, 0.08, 1.0), emission_strength=4.5)

    bm_p = bmesh.new()
    bmesh.ops.create_cube(bm_p, size=1.0, matrix=Matrix.Translation((0, 0, 0.65)) @ Matrix.Diagonal((0.16, 0.16, 1.32, 1.0)))
    bmesh.ops.bevel(bm_p, geom=list(bm_p.edges), offset=0.015, segments=2, affect="EDGES", clamp_overlap=True)
    _link("Post_Wood", bm_p, mat_wood, root, smooth=True)

    bm_r = bmesh.new()
    bmesh.ops.create_cube(bm_r, size=1.0, matrix=Matrix.Translation((0, 0.086, 1.08)) @ Matrix.Diagonal((0.12, 0.025, 0.20, 1.0)))
    _link("Post_Reflector", bm_r, mat_ref, root, smooth=False)
    return root


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser()
    p.add_argument("--output-dir", default="outputs")
    p.add_argument("--mode", choices=["preview", "still", "turntable"], default="preview")
    p.add_argument("--samples", type=int, default=32)
    p.add_argument("--res-x", type=int, default=1280)
    p.add_argument("--res-y", type=int, default=720)
    p.add_argument("--frames", type=int, default=16)
    p.add_argument("--fps", type=int, default=24)
    p.add_argument("--device", default="AUTO")
    p.add_argument("--export-glb", action="store_true")
    p.add_argument("--save-blend", action="store_true")
    return p


def main() -> None:
    args = parse_script_args(build_parser())
    os.makedirs(args.output_dir, exist_ok=True)
    scene = reset_scene()

    pine = build_alpine_pine()
    boulder = build_snow_boulder()
    post = build_trail_post()

    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.output_dir, "canada_snow_props.blend"))
    if args.export_glb:
        bpy.ops.object.select_all(action="DESELECT")
        for r in (pine, boulder, post):
            r.select_set(True)
            for c in r.children:
                c.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(args.output_dir, "canada_snow_props.glb"), export_format="GLB", use_selection=True, export_apply=True, export_yup=True)

    pine.location = (-2.8, 0.0, 0.0)
    boulder.location = (1.4, -0.3, 0.0)
    post.location = (3.6, 0.2, 0.0)

    bm_g = bmesh.new()
    bmesh.ops.create_grid(bm_g, x_segments=6, y_segments=6, size=18.0)
    floor = bpy.data.objects.new("Stage_Floor", bpy.data.meshes.new("Stage_Floor"))
    bm_g.to_mesh(floor.data)
    bm_g.free()
    floor.data.materials.append(_make_textured_mat("StageSnow", "snow_diff.webp", "snow_nor.webp", (0.85, 0.90, 0.96, 1.0), roughness=0.58))
    bpy.context.collection.objects.link(floor)

    setup_studio_world(scene, top_color=(0.14, 0.25, 0.42, 1.0), bottom_color=(0.45, 0.56, 0.70, 1.0), strength=1.2)
    create_area_light("Sun", (8.0, 6.5, 9.0), (0.0, 0.0, 3.0), energy=780.0, color=(1.0, 0.97, 0.92), size=4.0)
    create_area_light("Fill", (-6.0, 4.0, 4.5), (0.0, 0.0, 3.0), energy=300.0, color=(0.72, 0.85, 1.0), size=5.0)
    pref = ("OPTIX", "CUDA", "CPU") if args.device.upper() == "AUTO" else (args.device.upper(), "CPU")
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=pref, fps=args.fps)

    cam = create_camera("PropCam", (0.8, 16.5, 4.9), (0.0, 0.0, 3.5), lens=34.0)
    scene.camera = cam
    scene.render.filepath = os.path.join(args.output_dir, "preview_props.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
