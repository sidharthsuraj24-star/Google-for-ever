"""Clean-room HQ Blender 5.2 builder for the Canada Snow winter forest & snowkit:
  - AlpinePine   (tall flared-root frosted spruce with real 3D snow-pillow mantles)
  - SnowPine     (sculptural curving Lodgepole/Scots pine with limbs & puffy snow pads)
  - FrostBirch   (slender silver birch with white bark & arcing frosted branches)
  - SnowBush     (low evergreen juniper bush blanketed in thick snow cushions)
  - SnowBoulder  (3-stone craggy granite outcrop cluster with snow pillows & icicles)
  - SnowDrift    (wind-carved sastrugi snowdrift ridge with sharp curled crest)
  - TrailPost    (timber roadside marker with glowing reflector)

Exports separate named roots in canada_snow_props.glb with shared materials for fast
WebGL2 InstancedMesh rendering (~14 draw calls for the entire forest!).
"""

from __future__ import annotations

import argparse
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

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


def _make_mat(
    name: str,
    diff_file=None,
    nor_file=None,
    fallback_color=(0.5, 0.5, 0.5, 1.0),
    roughness=0.82,
    alpha_clip=False,
    alpha_val=1.0,
    emission_color=None,
    emission_strength=0.0,
    coat=0.0,
    use_vcol=False,
):
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Base Color"].default_value = fallback_color
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if alpha_val < 1.0 and "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha_val

    if emission_color is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission_color
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    if use_vcol:
        attr = nt.nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Col"
        nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    elif diff_file:
        img = _load_image(diff_file, "sRGB")
        if img is not None:
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = img
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
            if alpha_clip:
                nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
                if hasattr(mat, "blend_method"):
                    mat.blend_method = "CLIP"
                    mat.alpha_threshold = 0.34

    if nor_file:
        img_n = _load_image(nor_file, "Non-Color")
        if img_n is not None:
            tex_n = nt.nodes.new("ShaderNodeTexImage")
            tex_n.image = img_n
            nmap = nt.nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = 0.95
            nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
            nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def _shared_mats() -> dict[str, bpy.types.Material]:
    return {
        "bark": _make_mat("Mat_SpruceBark", "bark_diff.webp", "bark_nor.webp", (0.16, 0.10, 0.06, 1.0), roughness=0.92),
        "birch": _make_mat("Mat_BirchBark", "birch_bark.webp", None, (0.86, 0.87, 0.89, 1.0), roughness=0.78),
        "bough": _make_mat("Mat_SpruceBough", "pine_bough.png", None, (0.08, 0.24, 0.15, 1.0), roughness=0.70, alpha_clip=True),
        "snow": _make_mat("Mat_PillowSnow", "snow_diff.webp", "snow_nor.webp", (0.94, 0.97, 1.0, 1.0), roughness=0.56, coat=0.08),
        "rock": _make_mat("Mat_GraniteRock", "rock_diff.webp", "rock_nor.webp", (0.30, 0.34, 0.40, 1.0), roughness=0.86),
        "ice": _make_mat("Mat_IceIcicle", None, None, (0.76, 0.90, 0.99, 0.82), roughness=0.06, alpha_val=0.82, coat=1.0),
        "ref": _make_mat("Mat_TrailReflector", None, None, (1.0, 0.36, 0.08, 1.0), roughness=0.2, emission_color=(1.0, 0.38, 0.08, 1.0), emission_strength=4.5),
    }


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


def _make_curved_tube(name: str, pts_r: list[tuple[Vector, float]], segs: int, mat: bpy.types.Material, parent: bpy.types.Object, v_scale=2.5):
    """Extrude a smooth tapered curved trunk/branch with cylindrical UVs."""
    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new("UVMap")
    rings = []
    acc_len = 0.0
    for i, (pt, rad) in enumerate(pts_r):
        if i > 0:
            acc_len += (pt - pts_r[i - 1][0]).length
        if i == 0:
            tan = (pts_r[1][0] - pt).normalized()
        elif i == len(pts_r) - 1:
            tan = (pt - pts_r[i - 1][0]).normalized()
        else:
            tan = (pts_r[i + 1][0] - pts_r[i - 1][0]).normalized()
        ref = Vector((1.0, 0.0, 0.0)) if abs(tan.x) < 0.85 else Vector((0.0, 1.0, 0.0))
        binorm = tan.cross(ref).normalized()
        norm = binorm.cross(tan).normalized()
        row = []
        for s in range(segs):
            a = (s / segs) * math.tau
            offset = (norm * math.cos(a) + binorm * math.sin(a)) * rad
            row.append(bm.verts.new(pt + offset))
        rings.append((row, acc_len * 0.45 * v_scale))

    for i in range(len(rings) - 1):
        r0, v0 = rings[i]
        r1, v1 = rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            u0, u1 = s / segs * 2.0, (s + 1) / segs * 2.0
            f.loops[0][uv_l].uv = (u0, v0)
            f.loops[1][uv_l].uv = (u1, v0)
            f.loops[2][uv_l].uv = (u1, v1)
            f.loops[3][uv_l].uv = (u0, v1)
    # Close tip cap
    top_r = rings[-1][0]
    if len(top_r) >= 3:
        bm.faces.new(top_r)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link(name, bm, mat, parent, smooth=True)


def _make_bough_card(name: str, width: float, length: float, mat: bpy.types.Material, parent: bpy.types.Object, loc, rot, droop=0.24):
    """Gently drooping arched quad strip with clean 0..1 UVs for frosted spruce foliage."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    segs = 3
    rows = []
    for i in range(segs + 1):
        t = i / segs
        y = t * length
        z = -droop * length * (t ** 1.55)
        hw = width * 0.5 * (1.0 - 0.08 * t)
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


def _make_snow_pillow(name: str, rx: float, ry: float, rz: float, mat: bpy.types.Material, parent: bpy.types.Object, loc, rot=(0.0, 0.0, 0.0), seed=1.0, subdiv=2):
    """Sculptural 3D pillowy snow cushion (flattened under-shelf, gently rippled soft dome on top)."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=1.0)
    uv_l = bm.loops.layers.uv.new("UVMap")
    for v in bm.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        bump = (
            1.0
            + 0.14 * math.sin(nx * 3.4 + seed)
            + 0.10 * math.cos(ny * 4.1 - seed * 1.3)
            + 0.06 * math.sin((nx + ny) * 6.2 + seed * 2.1)
        )
        # Flatten bottom slightly so snow rests convincingly on branches/rocks
        if nz < 0.0:
            nz_out = nz * 0.36
            swell = 1.0 + 0.08 * (1.0 + nz)
        else:
            nz_out = (nz ** 0.85) * 1.08
            swell = 1.0
        v.co.x = nx * rx * bump * swell
        v.co.y = ny * ry * bump * swell
        v.co.z = nz_out * rz * (0.94 + 0.10 * math.sin(nx * 2.6 + ny * 2.2 + seed))
    for f in bm.faces:
        for lp in f.loops:
            lp[uv_l].uv = (lp.vert.co.x * 0.35 + 0.5, lp.vert.co.y * 0.35 + 0.5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = _link(name, bm, mat, parent, smooth=True)
    obj.location = loc
    obj.rotation_euler = rot
    return obj


def _make_icicle(name: str, height: float, rad: float, mat: bpy.types.Material, parent: bpy.types.Object, loc):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=6, radius1=0.008, radius2=rad, depth=height)
    for v in bm.verts:
        v.co.z -= height * 0.5
    obj = _link(name, bm, mat, parent, smooth=True)
    obj.location = loc
    return obj


def build_alpine_pine() -> bpy.types.Object:
    """Hero #1: Tall flared-root boreal spruce with layered frosted boughs + 3D snow-pillow mantles."""
    mats = _shared_mats()
    root = bpy.data.objects.new("AlpinePine", None)
    bpy.context.collection.objects.link(root)

    # Flared trunk with gentle natural sway
    pts = [
        (Vector((0.0, 0.0, -0.15)), 0.42),
        (Vector((0.0, 0.0, 0.35)), 0.30),
        (Vector((0.03, 0.02, 1.8)), 0.23),
        (Vector((-0.02, 0.04, 3.8)), 0.17),
        (Vector((0.02, -0.02, 6.0)), 0.10),
        (Vector((0.0, 0.0, 8.2)), 0.025),
    ]
    _make_curved_tube("Pine_Trunk", pts, 10, mats["bark"], root, v_scale=2.2)

    rng = random.Random(2026)
    whorls = [
        (1.65, 7, 2.85, 2.65, -0.58, True),
        (2.35, 7, 2.68, 2.50, -0.54, True),
        (3.05, 7, 2.48, 2.34, -0.50, True),
        (3.75, 7, 2.25, 2.15, -0.46, True),
        (4.42, 6, 2.02, 1.98, -0.42, True),
        (5.05, 6, 1.78, 1.78, -0.38, True),
        (5.65, 6, 1.54, 1.56, -0.34, True),
        (6.22, 6, 1.30, 1.34, -0.28, True),
        (6.75, 6, 1.18, 1.24, -0.22, True),
        (7.24, 5, 0.96, 1.05, -0.10, True),
        (7.68, 5, 0.78, 0.88, 0.06, False),
        (8.02, 4, 0.56, 0.68, 0.25, False),
    ]
    for w_idx, (z, count, blen, bwid, pitch, add_pillow) in enumerate(whorls):
        twist = w_idx * 0.49
        for i in range(count):
            yaw = twist + (i / count) * math.tau + rng.uniform(-0.14, 0.14)
            bl = blen * rng.uniform(0.92, 1.08)
            bw = bwid * rng.uniform(0.92, 1.08)
            pt_pitch = pitch + rng.uniform(-0.07, 0.07)
            _make_bough_card(
                f"Pine_Bough_{w_idx}_{i}",
                bw,
                bl,
                mats["bough"],
                root,
                (0.0, 0.0, z + rng.uniform(-0.06, 0.06)),
                (pt_pitch, rng.uniform(-0.10, 0.10), yaw),
                droop=0.25,
            )
            # Volumetric 3D snow pillow sitting snugly directly atop the boughs (no gaps!)
            if add_pillow and (i % 2 == 0 or w_idx % 2 == 0) and i < 4:
                dist = bl * rng.uniform(0.36, 0.52)
                px = -math.sin(yaw) * dist
                py = math.cos(yaw) * dist
                pz = z + math.sin(pt_pitch) * dist * 0.52 - 0.16 * (dist ** 1.12) + 0.08
                _make_snow_pillow(
                    f"Pine_SnowCap_{w_idx}_{i}",
                    bw * 0.28,
                    bl * 0.30,
                    0.16 + 0.05 * (1.0 - w_idx / len(whorls)),
                    mats["snow"],
                    root,
                    (px, py, pz),
                    (pt_pitch * 0.55, rng.uniform(-0.08, 0.08), yaw),
                    seed=w_idx * 7.3 + i * 2.1,
                    subdiv=1,
                )

    for i in range(4):
        _make_bough_card(f"Pine_Tip_{i}", 0.92, 1.25, mats["bough"], root, (0, 0, 7.82), (math.radians(66), 0, i * math.pi / 2.0), droop=0.06)
    _make_snow_pillow("Pine_TopSnow", 0.34, 0.34, 0.20, mats["snow"], root, (0, 0, 7.72), seed=99.0, subdiv=1)
    return root


def build_snow_pine() -> bpy.types.Object:
    """Hero #2: Curving Lodgepole/Scots alpine pine with lush dense foliage pads & hugged snow cushions."""
    mats = _shared_mats()
    root = bpy.data.objects.new("SnowPine", None)
    bpy.context.collection.objects.link(root)

    trunk_pts = [
        (Vector((0.0, 0.0, -0.15)), 0.42),
        (Vector((0.05, 0.0, 0.45)), 0.30),
        (Vector((0.28, -0.10, 2.0)), 0.25),
        (Vector((0.08, 0.16, 3.8)), 0.20),
        (Vector((-0.24, 0.10, 5.4)), 0.15),
        (Vector((-0.05, -0.04, 6.9)), 0.09),
        (Vector((0.08, 0.0, 7.9)), 0.04),
    ]
    _make_curved_tube("SPine_Trunk", trunk_pts, 9, mats["bark"], root, v_scale=2.2)

    limbs = [
        (Vector((0.20, -0.05, 2.85)), Vector((1.05, -0.40, 3.15)), Vector((1.95, -0.68, 3.05)), 0.13, 1.15),
        (Vector((0.12, 0.12, 3.65)), Vector((-0.98, 0.50, 3.95)), Vector((-1.95, 0.85, 3.88)), 0.13, 1.22),
        (Vector((-0.02, 0.14, 4.55)), Vector((0.82, 0.98, 4.90)), Vector((1.60, 1.55, 4.82)), 0.11, 1.08),
        (Vector((-0.18, 0.10, 5.25)), Vector((-1.08, -0.55, 5.60)), Vector((-1.80, -1.00, 5.55)), 0.10, 1.05),
        (Vector((-0.12, 0.02, 6.15)), Vector((0.72, -0.48, 6.55)), Vector((1.30, -0.78, 6.52)), 0.08, 0.92),
        (Vector((-0.04, -0.02, 6.88)), Vector((-0.60, 0.30, 7.30)), Vector((-1.00, 0.52, 7.30)), 0.07, 0.86),
    ]
    rng = random.Random(4219)
    for idx, (p0, p1, p2, r0, sc) in enumerate(limbs):
        _make_curved_tube(f"SPine_Limb_{idx}", [(p0, r0), (p1, r0 * 0.65), (p2, r0 * 0.30)], 6, mats["bark"], root, v_scale=2.0)
        pad_ctr = p2 * 0.66 + p1 * 0.34
        # Dense 6-card 360-degree evergreen needle cushion (zero bare pancake look!)
        for k in range(6):
            yaw = (k / 6.0) * math.tau + rng.uniform(-0.18, 0.18)
            pitch = -0.22 + (k % 2) * 0.24
            _make_bough_card(
                f"SPine_Card_{idx}_{k}",
                1.85 * sc,
                1.95 * sc,
                mats["bough"],
                root,
                pad_ctr + Vector((0, 0, -0.04 + (k % 2) * 0.10)),
                (pitch, rng.uniform(-0.08, 0.08), yaw),
                droop=0.18,
            )
        # Nested multi-lobe snow pillows hugging down directly into the evergreen foliage
        _make_snow_pillow(f"SPine_Pad_{idx}", 0.92 * sc, 0.82 * sc, 0.28 * sc, mats["snow"], root, pad_ctr + Vector((0, 0, 0.14)), (0.0, 0.0, rng.uniform(0, math.tau)), seed=idx * 5.7, subdiv=2)
        _make_snow_pillow(f"SPine_SubPadA_{idx}", 0.68 * sc, 0.60 * sc, 0.22 * sc, mats["snow"], root, p1 + Vector((0.18, -0.12, 0.14)), (0.0, 0.0, rng.uniform(0, math.tau)), seed=idx * 9.3, subdiv=1)
        _make_snow_pillow(f"SPine_SubPadB_{idx}", 0.56 * sc, 0.52 * sc, 0.18 * sc, mats["snow"], root, p2 * 0.84 + p1 * 0.16 + Vector((0, 0, 0.10)), (0.0, 0.0, rng.uniform(0, math.tau)), seed=idx * 12.1, subdiv=1)

    # Full dense crown cluster
    for k in range(6):
        _make_bough_card(f"SPine_CrownCard_{k}", 1.75, 1.85, mats["bough"], root, (0.05, 0.0, 7.50), (-0.16 + (k % 2) * 0.26, 0.0, k * math.tau / 6.0), droop=0.16)
    _make_snow_pillow("SPine_CrownSnow", 0.96, 0.90, 0.30, mats["snow"], root, (0.05, 0.0, 7.72), seed=31.4, subdiv=2)
    return root


def build_frost_birch() -> bpy.types.Object:
    """Hero #3: Silver birch with crisp white lenticel bark & dark contrasting frosted branches."""
    mats = _shared_mats()
    root = bpy.data.objects.new("FrostBirch", None)
    bpy.context.collection.objects.link(root)

    t_main = [
        (Vector((0.0, 0.0, -0.15)), 0.30),
        (Vector((0.0, 0.0, 0.45)), 0.22),
        (Vector((0.10, 0.04, 2.2)), 0.17),
        (Vector((-0.08, 0.14, 4.2)), 0.12),
        (Vector((0.08, 0.08, 6.2)), 0.068),
        (Vector((-0.04, 0.02, 7.8)), 0.028),
    ]
    _make_curved_tube("Birch_Trunk", t_main, 8, mats["birch"], root, v_scale=2.2)

    t_fork = [
        (Vector((0.04, 0.02, 2.0)), 0.13),
        (Vector((-0.44, -0.24, 3.6)), 0.10),
        (Vector((-0.72, -0.34, 5.4)), 0.062),
        (Vector((-0.90, -0.28, 7.0)), 0.028),
    ]
    _make_curved_tube("Birch_Fork", t_fork, 7, mats["birch"], root, v_scale=2.2)

    rng = random.Random(8842)
    # Visible dark woody primary arches + delicate rime-snowed weeping secondary tips so silhouette pops!
    for i in range(14):
        h = 2.6 + (i / 13.0) * 4.2
        yaw = i * 2.399 + rng.uniform(-0.2, 0.2)
        dir_xy = Vector((math.cos(yaw), math.sin(yaw), 0.0))
        base = Vector((0.0, 0.0, h))
        if i % 3 == 0:
            base += Vector((-0.48, -0.24, 0.1))
        out_len = 1.65 - 0.55 * (i / 14.0) + rng.uniform(-0.15, 0.24)
        p1 = base + dir_xy * (out_len * 0.52) + Vector((0, 0, 0.72))
        p2 = base + dir_xy * out_len + Vector((0, 0, 0.22))
        p3 = base + dir_xy * (out_len * 1.18) + Vector((0, 0, -0.68))
        _make_curved_tube(f"Birch_Branch_{i}", [(base, 0.062), (p1, 0.042), (p2, 0.026)], 5, mats["bark"], root, v_scale=1.2)
        _make_curved_tube(f"Birch_Weep_{i}", [(p2, 0.028), (p3, 0.012)], 5, mats["snow"], root, v_scale=1.0)
        for side in (-1, 1):
            s_dir = Vector((math.cos(yaw + side * 0.72), math.sin(yaw + side * 0.72), 0.0))
            sp2 = p1 + s_dir * 0.72 + Vector((0, 0, -0.32))
            _make_curved_tube(f"Birch_Twig_{i}_{side}", [(p1, 0.026), (sp2, 0.011)], 4, mats["bark"], root, v_scale=1.0)
            if i % 2 == 0:
                _make_snow_pillow(f"Birch_Rime_{i}_{side}", 0.28, 0.18, 0.10, mats["snow"], root, p1 * 0.5 + sp2 * 0.5 + Vector((0, 0, 0.06)), seed=i * 3.1 + side, subdiv=1)
    return root


def build_snow_bush() -> bpy.types.Object:
    """Ground prop #6: Lush evergreen frosted bush blanketed in thick snow cushions."""
    mats = _shared_mats()
    root = bpy.data.objects.new("SnowBush", None)
    bpy.context.collection.objects.link(root)

    rng = random.Random(5512)
    for i in range(14):
        yaw = (i / 14.0) * math.tau + rng.uniform(-0.18, 0.18)
        pitch = 0.08 + (i % 3) * 0.28
        _make_bough_card(f"Bush_Card_{i}", 1.32, 1.52, mats["bough"], root, (0, 0, 0.08 + (i % 3) * 0.14), (pitch, rng.uniform(-0.1, 0.1), yaw), droop=0.28)
    pillows = [
        ((0.0, 0.0, 0.86), 0.60, 0.54, 0.28),
        ((0.68, 0.25, 0.48), 0.52, 0.44, 0.23),
        ((-0.65, 0.35, 0.52), 0.50, 0.46, 0.24),
        ((0.18, -0.68, 0.46), 0.52, 0.42, 0.22),
        ((-0.42, -0.58, 0.42), 0.46, 0.40, 0.20),
    ]
    for idx, (loc, rx, ry, rz) in enumerate(pillows):
        _make_snow_pillow(f"Bush_Snow_{idx}", rx, ry, rz, mats["snow"], root, loc, seed=idx * 4.3, subdiv=1)
    return root


def build_snow_boulder() -> bpy.types.Object:
    """Ground prop #2/#4: Multi-stone craggy granite outcrop cluster with thick snow pillows & icicles."""
    mats = _shared_mats()
    root = bpy.data.objects.new("SnowBoulder", None)
    bpy.context.collection.objects.link(root)

    stones = [
        ((0.0, 0.0, 0.42), 1.50, 1.24, 0.92, 1.1),
        ((1.05, -0.52, 0.22), 0.88, 0.78, 0.62, 4.7),
        ((-0.98, 0.44, 0.26), 0.82, 0.92, 0.66, 8.3),
    ]
    for s_idx, (off, sx, sy, sz, seed) in enumerate(stones):
        ox, oy, oz = off
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
        uv_l = bm.loops.layers.uv.new("UVMap")
        for v in bm.verts:
            x, y, z = v.co.x, v.co.y, v.co.z
            crag = (
                1.0
                + 0.20 * (1.0 - 2.0 * abs(math.sin(x * 2.4 + y * 1.9 + seed)))
                + 0.14 * math.cos(z * 4.1 - x * 2.3 + seed)
            )
            v.co.x = x * sx * crag
            v.co.y = y * sy * crag
            v.co.z = max(-0.48, z * sz * crag)
        for f in bm.faces:
            for lp in f.loops:
                lp[uv_l].uv = (lp.vert.co.x * 0.45 + 0.5, lp.vert.co.y * 0.45 + 0.5)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        obj = _link(f"Boulder_Rock_{s_idx}", bm, mats["rock"], root, smooth=False)
        obj.location = off

        _make_snow_pillow(
            f"Boulder_Snow_{s_idx}",
            sx * 0.98,
            sy * 0.96,
            sz * 0.42,
            mats["snow"],
            root,
            (ox, oy, oz + sz * 0.66),
            seed=seed * 2.7,
            subdiv=2,
        )

    # Visible glossy glacial icicles hanging clearly off the snow overhang lip
    icicles = [
        ((0.45, 1.38, 0.98), 0.52, 0.055),
        ((0.72, 1.24, 0.92), 0.36, 0.042),
        ((-0.38, 1.34, 0.96), 0.46, 0.050),
        ((-0.14, 1.42, 0.98), 0.32, 0.040),
    ]
    for idx, (loc, h, r) in enumerate(icicles):
        _make_icicle(f"Boulder_Icicle_{idx}", h, r, mats["ice"], root, loc)
    return root


def build_snow_drift() -> bpy.types.Object:
    """Ground prop #1: Sculptural wind-swept sastrugi snowdrift with crisp crest curl & ripples."""
    mats = _shared_mats()
    root = bpy.data.objects.new("SnowDrift", None)
    bpy.context.collection.objects.link(root)

    bm = bmesh.new()
    uv_l = bm.loops.layers.uv.new("UVMap")
    nx, ny = 20, 14
    sx, sy = 6.2, 3.6
    grid = []
    for iy in range(ny + 1):
        v = iy / ny
        row = []
        for ix in range(nx + 1):
            u = ix / nx
            px = (u - 0.5) * sx
            py = (v - 0.5) * sy
            # Smooth perimeter taper to sink cleanly into snow terrain with zero seam
            ex = math.sin(u * math.pi)
            ey = math.sin(v * math.pi)
            env = (ex ** 1.15) * (ey ** 1.25)
            # Asymmetric windward crest skewed toward +X, curving along Y
            curve = math.sin((v - 0.5) * 3.1) * 0.45
            crest_u = 0.62 + curve * 0.14
            ridge = math.exp(-(((u - crest_u) / (0.28 if u < crest_u else 0.16)) ** 2))
            flute = 0.08 * math.sin(u * 14.0 + v * 6.0) + 0.04 * math.cos(v * 11.0 - u * 5.0)
            pz = env * (ridge * 1.15 + 0.22 + flute) - 0.12
            row.append((bm.verts.new((px, py, pz)), u, v))
        grid.append(row)

    for iy in range(ny):
        for ix in range(nx):
            a, b, c, d = grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]
            f = bm.faces.new((a[0], b[0], c[0], d[0]))
            for lp, pt in zip(f.loops, (a, b, c, d)):
                lp[uv_l].uv = (pt[1] * 1.6, pt[2] * 1.2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _link("Drift_Mesh", bm, mats["snow"], root, smooth=True)
    return root


def build_trail_post() -> bpy.types.Object:
    mats = _shared_mats()
    root = bpy.data.objects.new("TrailPost", None)
    bpy.context.collection.objects.link(root)

    bm_p = bmesh.new()
    bmesh.ops.create_cube(bm_p, size=1.0, matrix=Matrix.Translation((0, 0, 0.65)) @ Matrix.Diagonal((0.16, 0.16, 1.32, 1.0)))
    bmesh.ops.bevel(bm_p, geom=list(bm_p.edges), offset=0.015, segments=2, affect="EDGES", clamp_overlap=True)
    _link("Post_Wood", bm_p, mats["bark"], root, smooth=True)

    bm_r = bmesh.new()
    bmesh.ops.create_cube(bm_r, size=1.0, matrix=Matrix.Translation((0, 0.086, 1.08)) @ Matrix.Diagonal((0.12, 0.025, 0.20, 1.0)))
    _link("Post_Reflector", bm_r, mats["ref"], root, smooth=False)
    return root


def _select_recursive(obj: bpy.types.Object) -> None:
    obj.select_set(True)
    for ch in obj.children:
        _select_recursive(ch)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser()
    p.add_argument("--output-dir", default="outputs")
    p.add_argument("--mode", choices=["preview", "still", "turntable"], default="preview")
    p.add_argument("--samples", type=int, default=40)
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

    spruce = build_alpine_pine()
    spine = build_snow_pine()
    birch = build_frost_birch()
    bush = build_snow_bush()
    boulder = build_snow_boulder()
    drift = build_snow_drift()
    post = build_trail_post()

    all_roots = (spruce, spine, birch, bush, boulder, drift, post)
    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.output_dir, "canada_snow_props.blend"))
    if args.export_glb:
        bpy.ops.object.select_all(action="DESELECT")
        for r in all_roots:
            _select_recursive(r)
        bpy.ops.export_scene.gltf(
            filepath=os.path.join(args.output_dir, "canada_snow_props.glb"),
            export_format="GLB",
            use_selection=True,
            export_apply=True,
            export_yup=True,
        )

    # Arrange crisp 2-row studio catalog sheet matching user's reference image!
    spruce.location = (-5.8, -1.8, 0.0)
    spine.location = (0.0, -1.6, 0.0)
    birch.location = (5.6, -1.8, 0.0)
    drift.location = (-5.6, 4.2, 0.0)
    boulder.location = (-0.4, 3.8, 0.0)
    bush.location = (4.2, 4.0, 0.0)
    post.location = (7.2, 3.8, 0.0)

    bm_g = bmesh.new()
    bmesh.ops.create_grid(bm_g, x_segments=8, y_segments=8, size=24.0)
    floor = bpy.data.objects.new("Stage_Floor", bpy.data.meshes.new("Stage_Floor"))
    bm_g.to_mesh(floor.data)
    bm_g.free()
    floor.data.materials.append(_shared_mats()["snow"])
    bpy.context.collection.objects.link(floor)

    setup_studio_world(scene, top_color=(0.30, 0.46, 0.72, 1.0), bottom_color=(0.74, 0.84, 0.94, 1.0), strength=1.1)
    create_area_light("Sun", (12.0, 9.0, 11.0), (0.0, 0.5, 3.0), energy=1250.0, color=(1.0, 0.96, 0.90), size=4.5)
    create_area_light("Fill", (-10.0, 6.0, 6.0), (0.0, 0.5, 3.0), energy=520.0, color=(0.70, 0.86, 1.0), size=6.0)
    pref = ("OPTIX", "CUDA", "CPU") if args.device.upper() == "AUTO" else (args.device.upper(), "CPU")
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=pref, fps=args.fps)

    cam = create_camera("PropCam", (0.2, 22.8, 6.2), (0.0, 1.0, 3.2), lens=38.0)
    scene.camera = cam
    scene.render.filepath = os.path.join(args.output_dir, "preview_props.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
