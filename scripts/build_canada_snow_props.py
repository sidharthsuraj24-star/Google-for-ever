"""Clean-room procedural Blender 5.2 builder for Canada Snow biome props.

Exports separate named prop hierarchies inside canada_snow_props.glb:
    AlpinePine, SnowBoulder, TrailPost
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from blender_utils import (  # noqa: E402
    configure_cycles,
    create_area_light,
    create_camera,
    make_principled_material,
    parse_script_args,
    reset_scene,
    setup_studio_world,
)


def _link(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    for poly in obj.data.polygons:
        poly.use_smooth = False
    obj.parent = parent
    return obj


def build_alpine_pine(location: tuple[float, float, float]) -> bpy.types.Object:
    root = bpy.data.objects.new("AlpinePine", None)
    root.location = location
    bpy.context.collection.objects.link(root)

    mat_bark = make_principled_material("Mat_PineBark", base_color=(0.14, 0.085, 0.055, 1.0), roughness=0.92)
    mat_needles = make_principled_material("Mat_PineNeedles", base_color=(0.045, 0.14, 0.09, 1.0), roughness=0.78)
    mat_snow = make_principled_material("Mat_SnowCap", base_color=(0.86, 0.91, 0.97, 1.0), roughness=0.58, coat=0.15)

    bm_t = bmesh.new()
    bmesh.ops.create_cone(bm_t, cap_ends=True, segments=8, radius1=0.28, radius2=0.12, depth=2.6, matrix=Matrix.Translation((0, 0, 1.3)))
    _link("Pine_Trunk", bm_t, mat_bark, root)

    tiers = [
        (1.6, 2.25, 2.9),
        (3.15, 1.82, 2.6),
        (4.55, 1.38, 2.3),
        (5.85, 0.94, 2.0),
    ]
    for idx, (z, r, h) in enumerate(tiers):
        # Tapered dark green spruce cone
        bm_n = bmesh.new()
        bmesh.ops.create_cone(bm_n, cap_ends=True, segments=10, radius1=r, radius2=0.05, depth=h, matrix=Matrix.Translation((0, 0, z + h * 0.5)))
        _link(f"Pine_Tier_{idx}", bm_n, mat_needles, root)

        # Snow frost layer hugging the visible outer slope on every tier (upper tip cap on top tier)
        if idx == len(tiers) - 1:
            snow_h = h * 0.48
            snow_r = r * (snow_h / h) + 0.045
            snow_z = z + h - snow_h * 0.5 + 0.02
            snow_r2 = 0.055
        else:
            snow_h = 0.62
            bot_frac = 0.36
            top_frac = bot_frac + snow_h / h
            snow_r = r * (1.0 - bot_frac) + 0.06
            snow_r2 = r * (1.0 - top_frac) + 0.05
            snow_z = z + h * bot_frac + snow_h * 0.5
        bm_s = bmesh.new()
        bmesh.ops.create_cone(bm_s, cap_ends=True, segments=10, radius1=snow_r, radius2=snow_r2, depth=snow_h, matrix=Matrix.Translation((0, 0, snow_z)))
        _link(f"Pine_Snow_{idx}", bm_s, mat_snow, root)

    return root


def build_snow_boulder(location: tuple[float, float, float]) -> bpy.types.Object:
    root = bpy.data.objects.new("SnowBoulder", None)
    root.location = location
    bpy.context.collection.objects.link(root)

    mat_rock = make_principled_material("Mat_Granite", base_color=(0.24, 0.27, 0.31, 1.0), roughness=0.88)
    mat_snow = make_principled_material("Mat_BoulderSnow", base_color=(0.88, 0.92, 0.97, 1.0), roughness=0.56)

    def displace(v):
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        bump = 1.0 + 0.16 * math.sin(nx * 3.1 + ny * 2.3) + 0.10 * math.cos(nz * 4.2 - nx * 1.9)
        return nx * 1.32 * bump, ny * 1.02 * bump, max(-0.06, (nz * 0.76 * bump) + 0.42)

    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
    for v in bm.verts:
        v.co.x, v.co.y, v.co.z = displace(v)
    _link("Boulder_Rock", bm, mat_rock, root)

    # Duplicate upper rock faces as a contour-hugging snow drift cap
    bm_cap = bmesh.new()
    bmesh.ops.create_icosphere(bm_cap, subdivisions=2, radius=1.0)
    for v in bm_cap.verts:
        x, y, z = displace(v)
        v.co.x = x * 0.98
        v.co.y = y * 0.98
        v.co.z = z + 0.045
    remove_verts = [v for v in bm_cap.verts if v.co.z < 0.72]
    bmesh.ops.delete(bm_cap, geom=remove_verts, context="VERTS")
    _link("Boulder_SnowCap", bm_cap, mat_snow, root)
    return root


def build_trail_post(location: tuple[float, float, float]) -> bpy.types.Object:
    root = bpy.data.objects.new("TrailPost", None)
    root.location = location
    bpy.context.collection.objects.link(root)

    mat_wood = make_principled_material("Mat_Timber", base_color=(0.24, 0.14, 0.08, 1.0), roughness=0.86)
    mat_ref = make_principled_material("Mat_Reflector", base_color=(1.0, 0.35, 0.08, 1.0), emission_color=(1.0, 0.38, 0.08, 1.0), emission_strength=3.5)

    bm_p = bmesh.new()
    bmesh.ops.create_cube(bm_p, size=1.0, matrix=Matrix.Translation((0, 0, 0.65)) @ Matrix.Diagonal((0.16, 0.16, 1.3, 1.0)))
    _link("Post_Wood", bm_p, mat_wood, root)

    bm_r = bmesh.new()
    bmesh.ops.create_cube(bm_r, size=1.0, matrix=Matrix.Translation((0, 0.085, 1.08)) @ Matrix.Diagonal((0.12, 0.025, 0.18, 1.0)))
    _link("Post_Reflector", bm_r, mat_ref, root)
    return root


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser()
    p.add_argument("--output-dir", default="outputs")
    p.add_argument("--mode", choices=["preview", "still", "turntable"], default="preview")
    p.add_argument("--samples", type=int, default=20)
    p.add_argument("--res-x", type=int, default=800)
    p.add_argument("--res-y", type=int, default=450)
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

    pine = build_alpine_pine((0.0, 0.0, 0.0))
    boulder = build_snow_boulder((0.0, 0.0, 0.0))
    post = build_trail_post((0.0, 0.0, 0.0))

    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.output_dir, "canada_snow_props.blend"))

    if args.export_glb:
        bpy.ops.object.select_all(action="DESELECT")
        for r in (pine, boulder, post):
            r.select_set(True)
            for c in r.children:
                c.select_set(True)
        bpy.ops.export_scene.gltf(
            filepath=os.path.join(args.output_dir, "canada_snow_props.glb"),
            export_format="GLB",
            use_selection=True,
            export_apply=True,
            export_yup=True,
        )

    # Spread props apart for the Cycles showcase render
    pine.location = (-2.6, 0.0, 0.0)
    boulder.location = (1.2, -0.4, 0.0)
    post.location = (3.4, 0.3, 0.0)

    bm_g = bmesh.new()
    bmesh.ops.create_grid(bm_g, x_segments=6, y_segments=6, size=14.0)
    floor = bpy.data.objects.new("Stage_Floor", bpy.data.meshes.new("Stage_Floor"))
    bm_g.to_mesh(floor.data)
    bm_g.free()
    floor.data.materials.append(make_principled_material("StageSnow", base_color=(0.82, 0.88, 0.95, 1.0), roughness=0.6))
    bpy.context.collection.objects.link(floor)

    setup_studio_world(scene, top_color=(0.14, 0.25, 0.42, 1.0), bottom_color=(0.45, 0.55, 0.68, 1.0), strength=1.1)
    create_area_light("Sun", (7.0, 6.0, 8.0), (0.0, 0.0, 2.8), energy=650.0, color=(1.0, 0.97, 0.92), size=4.0)
    create_area_light("Fill", (-6.0, 4.0, 4.5), (0.0, 0.0, 2.8), energy=260.0, color=(0.72, 0.85, 1.0), size=5.0)
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=("OPTIX", "CUDA", "CPU"), fps=args.fps)

    cam = create_camera("PropCam", (1.2, 17.5, 5.2), (0.1, 0.0, 3.8), lens=32.0)
    scene.camera = cam
    scene.render.filepath = os.path.join(args.output_dir, "preview_props.png")
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
