"""Clean-room HQ Blender 5.2 builder for the Canada Snow Map, Snowbanks,
Canadian Rockies Amphitheater, Frozen Glacial Lake, Timber Rally Lodge & Start Gantry.

Coordinate invariant:
    Three.js world (wx, wy, wz) -> Blender (wx, -wz, wy)
    Blender glTF export (export_yup=True) -> Three.js (wx, wy, wz) exact 1:1 match!

Also temporarily places Northstar GT-R Rally v3 + AlpinePine + SnowBoulder for
3 photorealistic Cycles reality shots before/after exporting the clean static map GLB.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(SCRIPT_DIR)
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from blender_utils import configure_cycles, create_camera, parse_script_args, reset_scene  # noqa: E402
from build_canada_snow_car_hq import build_northstar_gtr  # noqa: E402
from build_canada_snow_props_hq import (  # noqa: E402
    build_alpine_pine,
    build_frost_birch,
    build_snow_boulder,
    build_snow_bush,
    build_snow_drift,
    build_snow_pine,
)

TEX_DIR = os.path.join(REPO_ROOT, "game", "textures", "snow")
LAYOUT_PATH = os.path.join(REPO_ROOT, "kaggle", "canada_snow_layout.json")


def _t2b(wx: float, wy: float, wz: float) -> tuple[float, float, float]:
    return (wx, -wz, wy)


def _load_img(filename: str, colorspace: str = "sRGB"):
    path = os.path.join(TEX_DIR, filename)
    if not os.path.exists(path):
        return None
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def _setup_alpine_hdri_world(scene: bpy.types.Scene) -> None:
    world = bpy.data.worlds.new("AlpineWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.35
    hdr_img = _load_img("horn_koppe_snow_1k.hdr", "Linear Rec.709")
    if hdr_img is None:
        hdr_img = _load_img("horn_koppe_snow_1k.hdr", "Non-Color")
    if hdr_img is not None:
        env = nt.nodes.new("ShaderNodeTexEnvironment")
        env.image = hdr_img
        nt.links.new(env.outputs["Color"], bg.inputs["Color"])
    else:
        bg.inputs["Color"].default_value = (0.48, 0.68, 0.92, 1.0)
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Warm crisp low-angle Rockies sun
    sun_data = bpy.data.lights.new("AlpineSun", type="SUN")
    sun_data.energy = 4.2
    sun_data.color = (1.0, 0.94, 0.84)
    sun_data.angle = math.radians(1.6)
    sun = bpy.data.objects.new("AlpineSun", sun_data)
    bpy.context.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(62), math.radians(14), math.radians(-38))


def _mat(name: str, color=(0.8, 0.8, 0.8, 1.0), metallic=0.0, roughness=0.75, emission=None, em_str=0.0, diff=None, nor=None, alpha=1.0, coat=0.0, use_vcol=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Alpha" in bsdf.inputs and alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = em_str

    if use_vcol:
        attr = nt.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Col"
        nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    elif diff:
        img = _load_img(diff, "sRGB")
        if img is not None:
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = img
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])

    if nor:
        img_n = _load_img(nor, "Non-Color")
        if img_n is not None:
            tn = nt.nodes.new("ShaderNodeTexImage")
            tn.image = img_n
            nm = nt.nodes.new("ShaderNodeNormalMap")
            nm.inputs["Strength"].default_value = 1.0
            nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
            nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return m


def _link_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, parent=None, smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    if parent is not None:
        obj.parent = parent
    return obj


def _smoothstep(e0: float, e1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3.0 - 2.0 * t)


def _sample_world(wx: float, wz: float, layout: dict) -> tuple[float, float, float]:
    """Mirror terrain.js math exactly so Blender map matches Three.js physics heightfield."""
    lc = layout["lakeCenter"]
    dx_l = (wx - lc["x"]) / layout["lakeRx"]
    dz_l = (wz - lc["z"]) / layout["lakeRz"]
    lake = 1.0 - _smoothstep(0.84, 1.18, math.hypot(dx_l, dz_l))

    samples = layout["roadSamples"]
    best_d2 = 1e18
    best_y = 2.4
    for s in samples:
        d2 = (wx - s["x"]) ** 2 + (wz - s["z"]) ** 2
        if d2 < best_d2:
            best_d2 = d2
            best_y = s["y"]
    road_dist = math.sqrt(best_d2)

    r = math.hypot(wx, wz)
    hills = (
        math.sin(wx * 0.018) * math.cos(wz * 0.015) * 6.5
        + math.sin((wx + wz) * 0.009) * 5.2
        + math.cos(wx * 0.043 - wz * 0.037) * 1.6
    )
    ridge = _smoothstep(182.0, 310.0, r) * (32.0 + 18.0 * (math.sin(math.atan2(wz, wx) * 5.0 + 0.4) ** 2))
    base_h = 2.4 + hills * 0.72 + ridge
    with_lake = base_h * (1.0 - lake) + layout["lakeY"] * lake
    rhw = layout["roadHalfWidth"]
    road_blend = 1.0 - _smoothstep(rhw + 1.0, 22.2, road_dist)
    height = with_lake * (1.0 - road_blend) + best_y * road_blend
    # Subtle micro wind-ripples strictly outside the flat plowed road corridor
    ripple = (1.0 - road_blend) * (1.0 - lake) * math.sin(wx * 0.22 + wz * 0.17) * 0.14
    return (height + ripple, road_dist, lake)


def _build_snow_terrain(layout: dict, root: bpy.types.Object) -> None:
    segs = 112
    size = layout["worldRadius"] * 2.25
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    vcol_layer = bm.loops.layers.color.new("Col")

    grid = []
    for iz in range(segs + 1):
        row = []
        wz = -size * 0.5 + (iz / segs) * size
        for ix in range(segs + 1):
            wx = -size * 0.5 + (ix / segs) * size
            wy, rd, lk = _sample_world(wx, wz, layout)
            v = bm.verts.new(_t2b(wx, wy, wz))
            row.append((v, wx, wy, wz, rd, lk))
        grid.append(row)

    for iz in range(segs):
        for ix in range(segs):
            a = grid[iz][ix]
            b = grid[iz][ix + 1]
            c = grid[iz + 1][ix + 1]
            d = grid[iz + 1][ix]
            f = bm.faces.new((a[0], d[0], c[0], b[0]))
            for loop, pt in zip(f.loops, (a, d, c, b)):
                _, wx, wy, wz, rd, _ = pt
                loop[uv_layer].uv = (wx * 0.14, wz * 0.14)
                # Wind-sculpted sastrugi shading: glacial icy-blue shadow troughs vs pure sunlit snow crests
                wave = 0.5 + 0.5 * math.sin(wx * 0.14 + wz * 0.09 + math.sin(wz * 0.07) * 1.4)
                bank_shade = 0.84 if (7.2 <= rd <= 11.8) else (0.91 + 0.09 * wave)
                rock_t = max(0.0, min(1.0, (wy - 22.0) / 16.0))
                r = (0.90 * bank_shade) * (1.0 - rock_t) + 0.28 * rock_t
                g = (0.94 * bank_shade + 0.02 * wave) * (1.0 - rock_t) + 0.34 * rock_t
                bl = (1.00 * (0.95 + 0.05 * bank_shade)) * (1.0 - rock_t) + 0.44 * rock_t
                loop[vcol_layer] = (r, g, bl, 1.0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mat_snow = _mat("Map_SnowGround", (0.94, 0.97, 1.0, 1.0), roughness=0.68, use_vcol=True, diff="snow_diff.webp", nor="snow_nor.webp")
    _link_obj("SnowTerrain", bm, mat_snow, root, smooth=True)


def _build_road_and_snowberms(layout: dict, root: bpy.types.Object) -> None:
    samples = layout["roadSamples"]
    n = len(samples)
    hw = layout["roadHalfWidth"] + 0.3
    bm_r = bmesh.new()
    uv_r = bm_r.loops.layers.uv.new("UVMap")
    bm_b = bmesh.new()
    uv_b = bm_b.loops.layers.uv.new("UVMap")
    vcol_b = bm_b.loops.layers.color.new("Col")

    r_rows = []
    b_rows = []
    dist = 0.0
    for i in range(n + 1):
        s = samples[i % n]
        if i > 0:
            p = samples[(i - 1) % n]
            dist += math.hypot(s["x"] - p["x"], s["z"] - p["z"])
        rx, rz = s["tz"], -s["tx"]
        pts_r = [(-hw - 0.4, -0.06, 0.0), (-hw, 0.06, 0.14), (0.0, 0.125, 0.5), (hw, 0.06, 0.86), (hw + 0.4, -0.06, 1.0)]
        r_rows.append([(bm_r.verts.new(_t2b(s["x"] + rx * lat, s["y"] + dy, s["z"] + rz * lat)), u, dist * 0.14) for lat, dy, u in pts_r])

        # Plush, softly rounded alpine snowbanks banking smoothly straight into the packed-snow road!
        drift_l = math.sin(i * 0.37) * 0.30 + math.cos(i * 0.91) * 0.16 + math.sin(i * 0.17) * 0.20
        drift_r = math.cos(i * 0.33) * 0.30 + math.sin(i * 0.87) * 0.16 + math.cos(i * 0.21) * 0.20
        pts_b = [
            (-hw - 5.6, -0.45, 0.0, (0.84, 0.90, 0.98)),
            (-hw - 2.6, 1.02 + drift_l, 0.42, (0.98, 0.99, 1.0)),
            (-hw - 0.85, 0.56 + drift_l * 0.45, 0.76, (0.86, 0.92, 0.99)),
            (-hw + 0.45, -0.05, 1.0, (0.76, 0.84, 0.95)),
            (hw - 0.45, -0.05, 0.0, (0.76, 0.84, 0.95)),
            (hw + 0.85, 0.56 + drift_r * 0.45, 0.24, (0.86, 0.92, 0.99)),
            (hw + 2.6, 1.02 + drift_r, 0.58, (0.98, 0.99, 1.0)),
            (hw + 5.6, -0.45, 1.0, (0.84, 0.90, 0.98)),
        ]
        b_rows.append([(bm_b.verts.new(_t2b(s["x"] + rx * lat, s["y"] + dy, s["z"] + rz * lat)), u, dist * 0.22, col) for lat, dy, u, col in pts_b])

    for i in range(n):
        for j in range(4):
            a, b, c, d = r_rows[i][j], r_rows[i][j + 1], r_rows[i + 1][j + 1], r_rows[i + 1][j]
            f = bm_r.faces.new((a[0], d[0], c[0], b[0]))
            for loop, pt in zip(f.loops, (a, d, c, b)):
                loop[uv_r].uv = (pt[1] * 1.4, pt[2])
        for base in (0, 4):
            for j in range(3):
                a, b, c, d = b_rows[i][base + j], b_rows[i][base + j + 1], b_rows[i + 1][base + j + 1], b_rows[i + 1][base + j]
                f = bm_b.faces.new((a[0], d[0], c[0], b[0]))
                for loop, pt in zip(f.loops, (a, d, c, b)):
                    loop[uv_b].uv = (pt[1] * 1.8, pt[2])
                    loop[vcol_b] = (*pt[3], 1.0)

    bmesh.ops.recalc_face_normals(bm_r, faces=bm_r.faces)
    bmesh.ops.recalc_face_normals(bm_b, faces=bm_b.faces)
    mat_road = _mat("Map_PlowedRoad", (0.28, 0.32, 0.36, 1.0), metallic=0.14, roughness=0.44, diff="asphalt_snow_diff.webp", nor="asphalt_snow_nor.webp")
    mat_berm = _mat("Map_SnowBerm", (0.95, 0.98, 1.0, 1.0), roughness=0.66, use_vcol=True, diff="snow_diff.webp", nor="snow_nor.webp")
    _link_obj("PlowedRoad", bm_r, mat_road, root, smooth=True)
    _link_obj("SnowBerms", bm_b, mat_berm, root, smooth=True)


def _build_rockies_layer(name: str, r_in: float, r_out: float, rad_segs: int, h_scale: float, base_y: float, seed: float, rock_rgb, snow_rgb, haze: float, root: bpy.types.Object) -> None:
    rings = 22 if rad_segs >= 200 else 18
    bm = bmesh.new()
    vcol = bm.loops.layers.color.new("Col")
    grid = []
    for i in range(rad_segs + 1):
        ang = (i / rad_segs) * math.tau
        ca, sa = math.cos(ang), math.sin(ang)
        row = []
        for j in range(rings + 1):
            rt = j / rings
            r = r_in + (r_out - r_in) * rt
            # Multi-octave ridged multifractal Alps arêtes & sharp glacial cirque spurs
            w_ang = ang + math.sin(ang * 5.0 + rt * 2.2 + seed) * 0.045
            n1 = 1.0 - abs(math.sin(w_ang * 4.0 + seed * 1.1))
            n2 = 1.0 - abs(math.sin(w_ang * 9.0 - seed * 1.9 + rt * 1.4))
            n3 = 1.0 - abs(math.sin(w_ang * 17.0 + seed * 0.7 - rt * 3.1))
            n4 = 1.0 - abs(math.sin(w_ang * 29.0 + rt * 5.8 + seed * 2.3))
            n5 = 1.0 - abs(math.sin(w_ang * 47.0 - rt * 7.6 + seed * 0.9))
            cirque = math.sin(ang * 11.0 + rt * 4.2 + seed) * 0.5 + 0.5
            rp = (n1 ** 1.45) * 0.36 + (n2 ** 1.85) * 0.25 + (n3 ** 1.7) * 0.16 + (n4 ** 1.5) * 0.13 + n5 * 0.10
            env = math.sin((rt ** 0.72) * math.pi)
            spine = math.exp(-(((rt - 0.58) / 0.24) ** 2))
            wy = base_y + max(0.0, (env * 0.56 + spine * 0.64) * rp * h_scale * (0.86 + 0.22 * cirque)) - (12.0 if rt == 0.0 else 0.0) - (28.0 if rt == 1.0 else 0.0)
            row.append((bm.verts.new(_t2b(ca * r, wy, sa * r)), wy))
        grid.append(row)

    for i in range(rad_segs):
        for j in range(rings):
            a, b, c, d = grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]
            bm.faces.new((a[0], d[0], c[0], b[0]))

    bm.normal_update()
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for f in bm.faces:
        for loop in f.loops:
            v = loop.vert
            ny = max(0.0, v.normal.z)  # Blender Z is up!
            wy = v.co.z
            h_norm = max(0.0, min(1.0, (wy - base_y) / h_scale))
            strata = math.sin(wy * 0.14 + math.atan2(v.co.y, v.co.x) * 3.0) * 0.08
            snow_m = max(0.0, min(1.0, (ny - 0.72 + strata) * 4.0 + (h_norm - 0.46) * 1.5))
            sr = rock_rgb[0] * (1.0 - snow_m) + snow_rgb[0] * snow_m
            sg = rock_rgb[1] * (1.0 - snow_m) + snow_rgb[1] * snow_m
            sb = rock_rgb[2] * (1.0 - snow_m) + snow_rgb[2] * snow_m
            hz = haze * (1.0 - h_norm * 0.35)
            loop[vcol] = (
                sr * (1.0 - hz) + 0.74 * hz,
                sg * (1.0 - hz) + 0.84 * hz,
                sb * (1.0 - hz) + 0.94 * hz,
                1.0,
            )

    mat = _mat(f"Mat_{name}", roughness=0.90, use_vcol=True)
    _link_obj(name, bm, mat, root, smooth=True)


def _add_box(name, size, loc, mat, parent, rot=(0.0, 0.0, 0.0), bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((size[0], size[1], size[2], 1.0)))
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)
    obj = _link_obj(name, bm, mat, parent, smooth=False)
    obj.location = loc
    obj.rotation_euler = rot
    return obj


def _build_timber_lodge(layout: dict, root: bpy.types.Object) -> None:
    ld = layout["lodge"]
    grp = bpy.data.objects.new("TimberLodge", None)
    bpy.context.collection.objects.link(grp)
    grp.parent = root
    grp.location = _t2b(ld["x"], ld["y"] - 0.15, ld["z"])
    # Match Three.js Y-rotation into Blender Z-rotation
    grp.rotation_euler = (0.0, 0.0, ld["heading"])

    mat_log = _mat("Lodge_CedarLog", (0.28, 0.16, 0.09, 1.0), roughness=0.82)
    mat_dark = _mat("Lodge_DarkBeam", (0.16, 0.10, 0.06, 1.0), roughness=0.86)
    mat_stone = _mat("Lodge_Stone", (0.34, 0.36, 0.40, 1.0), roughness=0.92)
    mat_snow = _mat("Lodge_RoofSnow", (0.94, 0.97, 1.0, 1.0), roughness=0.68)
    mat_glow = _mat("Lodge_WindowGlow", (1.0, 0.72, 0.32, 1.0), roughness=0.1, emission=(1.0, 0.66, 0.24, 1.0), em_str=5.2)

    # Stone foundation & porch deck
    _add_box("Lodge_Base", (10.4, 7.6, 0.9), (0, 0, 0.45), mat_stone, grp, bevel=0.06)
    _add_box("Lodge_Deck", (10.8, 2.8, 0.25), (0, 4.9, 0.78), mat_dark, grp, bevel=0.04)

    # Stacked log cabin walls
    for row in range(7):
        z = 1.15 + row * 0.48
        _add_box(f"Lodge_WallF_{row}", (9.6, 0.38, 0.42), (0, 3.3, z), mat_log, grp, bevel=0.08)
        _add_box(f"Lodge_WallB_{row}", (9.6, 0.38, 0.42), (0, -3.3, z), mat_log, grp, bevel=0.08)
        _add_box(f"Lodge_WallL_{row}", (0.38, 7.0, 0.42), (-4.7, 0, z), mat_log, grp, bevel=0.08)
        _add_box(f"Lodge_WallR_{row}", (0.38, 7.0, 0.42), (4.7, 0, z), mat_log, grp, bevel=0.08)

    # Glowing warm timber-framed windows & front door
    for wx in (-2.8, 2.8):
        _add_box(f"Lodge_WinF_{wx}", (1.8, 0.14, 1.5), (wx, 3.50, 2.6), mat_glow, grp)
        _add_box(f"Lodge_WinB_{wx}", (1.8, 0.14, 1.5), (wx, -3.50, 2.6), mat_glow, grp)
    _add_box("Lodge_Door", (1.4, 0.18, 2.4), (0, 3.50, 2.1), mat_dark, grp, bevel=0.03)

    # Front porch timber columns
    for px in (-4.8, -1.6, 1.6, 4.8):
        _add_box(f"Lodge_Post_{px}", (0.32, 0.32, 3.1), (px, 6.0, 2.4), mat_dark, grp, bevel=0.04)

    # Pitched chalet roof with heavy overhanging snow blanket
    _add_box("Lodge_RoofL", (11.6, 5.4, 0.32), (0, 2.45, 5.45), mat_dark, grp, rot=(math.radians(-26), 0, 0), bevel=0.05)
    _add_box("Lodge_RoofR", (11.6, 5.4, 0.32), (0, -2.15, 5.45), mat_dark, grp, rot=(math.radians(26), 0, 0), bevel=0.05)
    _add_box("Lodge_SnowL", (11.4, 5.1, 0.44), (0, 2.45, 5.78), mat_snow, grp, rot=(math.radians(-26), 0, 0), bevel=0.14)
    _add_box("Lodge_SnowR", (11.4, 5.1, 0.44), (0, -2.15, 5.78), mat_snow, grp, rot=(math.radians(26), 0, 0), bevel=0.14)

    # Tall stone chimney topped with snow cap
    _add_box("Lodge_Chimney", (1.5, 1.5, 8.2), (5.2, -1.2, 4.1), mat_stone, grp, bevel=0.08)
    _add_box("Lodge_ChimSnow", (1.7, 1.7, 0.35), (5.2, -1.2, 8.32), mat_snow, grp, bevel=0.10)


def _build_start_gantry(layout: dict, root: bpy.types.Object) -> None:
    cp = layout["checkpoints"][0]
    grp = bpy.data.objects.new("StartGantry", None)
    bpy.context.collection.objects.link(grp)
    grp.parent = root
    grp.location = _t2b(cp["x"], cp["y"], cp["z"])
    grp.rotation_euler = (0.0, 0.0, math.atan2(-cp["tx"], -cp["tz"]))

    hw = layout["roadHalfWidth"] + 1.55
    mat_timber = _mat("Gantry_Timber", (0.24, 0.14, 0.08, 1.0), roughness=0.84)
    mat_banner = _mat("Gantry_Crimson", (0.82, 0.14, 0.10, 1.0), roughness=0.38, emission=(0.45, 0.06, 0.04, 1.0), em_str=1.2)
    mat_lamp = _mat("Gantry_Lamp", (1.0, 0.96, 0.88, 1.0), roughness=0.1, emission=(1.0, 0.94, 0.80, 1.0), em_str=4.5)
    for sx in (-1, 1):
        _add_box(f"Gantry_Post_{sx}", (0.56, 0.56, 6.2), (sx * hw, 0, 3.1), mat_timber, grp, bevel=0.05)
        _add_box(f"Gantry_Brace_{sx}", (0.24, 0.24, 2.2), (sx * (hw - 0.7), 0, 5.2), mat_timber, grp, rot=(0, sx * math.radians(45), 0))
    _add_box("Gantry_Beam", (hw * 2 + 1.4, 0.72, 1.05), (0, 0, 5.85), mat_banner, grp, bevel=0.06)
    for lx in (-4.0, 0.0, 4.0):
        _add_box(f"Gantry_Lamp_{lx}", (0.9, 0.25, 0.18), (lx, 0.44, 5.38), mat_lamp, grp)


def _export_map_glb(filepath: str, map_root: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")

    def sel(obj):
        obj.select_set(True)
        for ch in obj.children:
            sel(ch)

    sel(map_root)
    bpy.ops.export_scene.gltf(filepath=filepath, export_format="GLB", use_selection=True, export_apply=True, export_yup=True)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser()
    p.add_argument("--output-dir", default="outputs")
    p.add_argument("--mode", choices=["preview", "still", "turntable"], default="preview")
    p.add_argument("--samples", type=int, default=32)
    p.add_argument("--res-x", type=int, default=960)
    p.add_argument("--res-y", type=int, default=540)
    p.add_argument("--frames", type=int, default=12)
    p.add_argument("--fps", type=int, default=24)
    p.add_argument("--device", default="AUTO")
    p.add_argument("--export-glb", action="store_true")
    p.add_argument("--save-blend", action="store_true")
    return p


def main() -> None:
    args = parse_script_args(build_parser())
    os.makedirs(args.output_dir, exist_ok=True)
    layout = json.loads(open(LAYOUT_PATH, encoding="utf-8").read())

    scene = reset_scene()
    map_root = bpy.data.objects.new("CanadaSnowMap", None)
    bpy.context.collection.objects.link(map_root)

    _build_snow_terrain(layout, map_root)
    _build_road_and_snowberms(layout, map_root)
    _build_rockies_layer("Rockies_Foothills", 252.0, 420.0, 184, 134.0, -6.0, 1.4, (0.18, 0.24, 0.34), (0.92, 0.95, 1.0), 0.12, map_root)
    _build_rockies_layer("Rockies_MainMassif", 390.0, 668.0, 224, 258.0, -4.0, 4.7, (0.22, 0.30, 0.42), (0.96, 0.98, 1.0), 0.24, map_root)
    _build_timber_lodge(layout, map_root)
    _build_start_gantry(layout, map_root)

    if args.export_glb:
        _export_map_glb(os.path.join(args.output_dir, "canada_snow_map.glb"), map_root)
    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.output_dir, "canada_snow_map.blend"))

    # Add glossy frozen glacial lake + instanced frosted pines/boulders + Northstar GT-R Rally for Cycles reality shots!
    lc = layout["lakeCenter"]
    bm_lk = bmesh.new()
    bmesh.ops.create_circle(bm_lk, cap_ends=True, radius=1.0, segments=48)
    lk = _link_obj("FrozenLake_Render", bm_lk, _mat("LakeIce", (0.48, 0.72, 0.88, 1.0), metallic=0.22, roughness=0.06, coat=1.0), smooth=True)
    lk.location = _t2b(lc["x"], layout["lakeY"] + 0.08, lc["z"])
    lk.scale = (layout["lakeRx"] * 0.99, layout["lakeRz"] * 0.99, 1.0)

    pine_proto = build_alpine_pine()
    pine_proto.location = (0, 0, -200)
    spine_proto = build_snow_pine()
    spine_proto.location = (0, 0, -200)
    birch_proto = build_frost_birch()
    birch_proto.location = (0, 0, -200)
    bush_proto = build_snow_bush()
    bush_proto.location = (0, 0, -200)
    drift_proto = build_snow_drift()
    drift_proto.location = (0, 0, -200)
    boulder_proto = build_snow_boulder()
    boulder_proto.location = (0, 0, -200)

    def _instance_hierarchy(proto, items, label, sink_mult=0.0):
        parts = [ch for ch in proto.children if ch.type == "MESH"]
        for idx, it in enumerate(items):
            grp = bpy.data.objects.new(f"{label}_{idx}", None)
            bpy.context.collection.objects.link(grp)
            grp.location = _t2b(it["x"], it["y"] - sink_mult * it["sc"], it["z"])
            grp.rotation_euler = (0.0, 0.0, it["rot"])
            grp.scale = (it["sc"], it["sc"], it["sc"])
            for p in parts:
                dup = bpy.data.objects.new(f"{p.name}_{idx}", p.data)
                bpy.context.collection.objects.link(dup)
                dup.parent = grp
                dup.location = p.location
                dup.rotation_euler = p.rotation_euler
                dup.scale = p.scale

    spruces, spines, birches = [], [], []
    for idx, it in enumerate(layout["pines"][:160]):
        m = idx % 10
        if m < 5:
            spruces.append(it)
        elif m < 8:
            spines.append(it)
        else:
            birches.append(it)

    _instance_hierarchy(pine_proto, spruces, "SpruceInst")
    _instance_hierarchy(spine_proto, spines, "SPineInst")
    _instance_hierarchy(birch_proto, birches, "BirchInst")
    _instance_hierarchy(boulder_proto, layout["boulders"], "BoulderInst", sink_mult=0.30)
    # Scatter sculpted snowdrifts & bushes along road shoulders in reality shots
    bush_items = [{"x": p["x"] + 2.6, "y": p["y"] + 0.12, "z": p["z"] - 1.8, "sc": 0.95, "rot": p["rot"] + 1.2} for p in spruces[:26]]
    drift_items = [{"x": p["x"] - 3.2, "y": p["y"] + 0.18, "z": p["z"] + 2.4, "sc": 1.15, "rot": p["rot"] * 0.7} for p in spines[:18]]
    _instance_hierarchy(bush_proto, bush_items, "BushInst")
    _instance_hierarchy(drift_proto, drift_items, "DriftInst")

    # Place Northstar GT-R Rally right on the snowy start corridor facing along the pass
    car = build_northstar_gtr()
    s0 = layout["roadSamples"][1]
    car.location = _t2b(s0["x"], s0["y"] + 0.14, s0["z"])
    car.rotation_euler = (0.0, 0.0, math.atan2(-s0["tx"], -s0["tz"]))

    _setup_alpine_hdri_world(scene)
    pref = ("OPTIX", "CUDA", "CPU") if args.device.upper() == "AUTO" else (args.device.upper(), "CPU")
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=pref, fps=args.fps)

    # 3 Cycles reality renders showing map, snow, lodge, gantry, Rockies, lake & car together
    s4 = layout["roadSamples"][4]
    fx, fz = s0["tx"], s0["tz"]
    shots = [
        ("map_road_pov.png", _t2b(s0["x"] - fx * 7.5, s0["y"] + 2.5, s0["z"] - fz * 7.5), _t2b(s4["x"], s4["y"] + 1.5, s4["z"]), 34.0),
        ("map_hero_aerial.png", _t2b(42.0, 58.0, -210.0), _t2b(0.0, 4.0, -60.0), 26.0),
        ("map_lakeside.png", _t2b(lc["x"] - 32.0, 4.5, lc["z"] + 46.0), _t2b(layout["lodge"]["x"], 4.0, layout["lodge"]["z"]), 28.0),
    ]
    for fname, loc, tgt, lens in shots:
        cam = create_camera(f"Cam_{fname}", loc, tgt, lens=lens)
        scene.camera = cam
        scene.render.filepath = os.path.join(args.output_dir, fname)
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
