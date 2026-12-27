"""Build and render the procedural 'Google-for-ever' showcase scene in headless Blender.

Example usage inside Google Colab:
    blender --background --python scripts/build_scene.py -- \
        --output-dir /content/outputs --mode preview --samples 16 --export-glb
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy

# Ensure sibling helpers in scripts/ can be imported when Blender runs this file directly.
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from blender_utils import (  # noqa: E402
    animate_turntable_camera,
    configure_cycles,
    create_camera,
    create_studio_lighting,
    export_glb,
    make_principled_material,
    parse_script_args,
    reset_scene,
    setup_studio_world,
)


def _smooth(obj: bpy.types.Object) -> None:
    for poly in obj.data.polygons:
        poly.use_smooth = True


def build_showcase_scene() -> None:
    """Create a procedural geometric orbital sculpture on a matte studio pedestal."""
    # Floor plane
    bpy.ops.mesh.primitive_plane_add(size=40.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "StudioFloor"
    floor.data.materials.append(
        make_principled_material(
            "Mat_Floor",
            base_color=(0.045, 0.052, 0.068, 1.0),
            metallic=0.1,
            roughness=0.58,
        )
    )

    # Stepped brushed-dark pedestal
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=1.55, depth=0.18, location=(0.0, 0.0, 0.09))
    pedestal_base = bpy.context.active_object
    pedestal_base.name = "PedestalBase"
    bpy.ops.object.modifier_add(type="BEVEL")
    pedestal_base.modifiers["Bevel"].width = 0.02
    pedestal_base.modifiers["Bevel"].segments = 4
    _smooth(pedestal_base)
    mat_pedestal = make_principled_material(
        "Mat_Pedestal",
        base_color=(0.09, 0.10, 0.13, 1.0),
        metallic=0.65,
        roughness=0.32,
        coat=0.25,
    )
    pedestal_base.data.materials.append(mat_pedestal)

    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=1.18, depth=0.12, location=(0.0, 0.0, 0.24))
    pedestal_top = bpy.context.active_object
    pedestal_top.name = "PedestalTop"
    bpy.ops.object.modifier_add(type="BEVEL")
    pedestal_top.modifiers["Bevel"].width = 0.015
    pedestal_top.modifiers["Bevel"].segments = 3
    _smooth(pedestal_top)
    pedestal_top.data.materials.append(mat_pedestal)

    # Sculpture center lifted clear above pedestal top (z=0.30) so max ring radius (1.28) floats cleanly
    center_z = 1.78

    # Four vivid accent orbs inspired by classic 4-color harmony
    palette = [
        ("Blue", (0.12, 0.42, 0.96, 1.0)),
        ("Red", (0.92, 0.16, 0.14, 1.0)),
        ("Yellow", (0.98, 0.68, 0.02, 1.0)),
        ("Green", (0.10, 0.62, 0.25, 1.0)),
    ]

    # Central glass core sphere
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=0.62, location=(0.0, 0.0, center_z))
    core = bpy.context.active_object
    core.name = "HeroCore"
    _smooth(core)
    core.data.materials.append(
        make_principled_material(
            "Mat_HeroCore",
            base_color=(0.86, 0.92, 1.0, 1.0),
            metallic=0.10,
            roughness=0.05,
            transmission=0.92,
            ior=1.48,
            coat=1.0,
            coat_roughness=0.02,
        )
    )

    # Inner glowing seed (balanced so AgX retains rich electric blue instead of clipping to flat white)
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.25, location=(0.0, 0.0, center_z))
    seed = bpy.context.active_object
    seed.name = "InnerSeed"
    _smooth(seed)
    seed.data.materials.append(
        make_principled_material(
            "Mat_InnerSeed",
            base_color=(0.15, 0.48, 1.0, 1.0),
            roughness=0.22,
            emission_color=(0.14, 0.50, 1.0, 1.0),
            emission_strength=3.6,
        )
    )

    # Intersecting metallic orbital rings
    ring_configs = [
        ("OrbitRing_A", 1.06, 0.040, (math.radians(66), 0.0, math.radians(18)), (0.92, 0.94, 0.98, 1.0)),
        ("OrbitRing_B", 1.24, 0.030, (math.radians(-58), math.radians(32), math.radians(-24)), (0.80, 0.86, 0.96, 1.0)),
    ]
    for name, major_r, minor_r, rot, color in ring_configs:
        bpy.ops.mesh.primitive_torus_add(
            major_segments=96,
            minor_segments=24,
            major_radius=major_r,
            minor_radius=minor_r,
            location=(0.0, 0.0, center_z),
            rotation=rot,
        )
        ring = bpy.context.active_object
        ring.name = name
        _smooth(ring)
        ring.data.materials.append(
            make_principled_material(
                f"Mat_{name}",
                base_color=color,
                metallic=1.0,
                roughness=0.14,
            )
        )

    # Four glossy accent orbiting nodes arranged so all four read clearly from the front camera
    orb_positions = [
        (-1.12, -0.58, center_z + 0.44),   # Blue (upper left-front)
        (1.06, -0.62, center_z + 0.36),    # Red (upper right-front)
        (-0.98, -0.45, center_z - 0.52),   # Yellow (lower left-front)
        (1.00, -0.48, center_z - 0.48),    # Green (lower right-front)
    ]
    for (label, color), pos in zip(palette, orb_positions):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=0.17, location=pos)
        orb = bpy.context.active_object
        orb.name = f"OrbitNode_{label}"
        _smooth(orb)
        orb.data.materials.append(
            make_principled_material(
                f"Mat_Node_{label}",
                base_color=color,
                metallic=0.22,
                roughness=0.12,
                coat=1.0,
                coat_roughness=0.04,
                emission_color=color,
                emission_strength=0.18,
            )
        )

    # Subtle glowing ring embedded on top of the pedestal
    bpy.ops.mesh.primitive_torus_add(
        major_segments=96,
        minor_segments=16,
        major_radius=1.05,
        minor_radius=0.015,
        location=(0.0, 0.0, 0.305),
    )
    halo = bpy.context.active_object
    halo.name = "PedestalHalo"
    _smooth(halo)
    halo.data.materials.append(
        make_principled_material(
            "Mat_PedestalHalo",
            base_color=(0.25, 0.62, 1.0, 1.0),
            emission_color=(0.25, 0.62, 1.0, 1.0),
            emission_strength=3.0,
        )
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Build and render the Google-for-ever Blender scene.")
    parser.add_argument("--output-dir", default="/content/outputs", help="Directory for renders and exports.")
    parser.add_argument("--mode", choices=["preview", "still", "turntable"], default="preview")
    parser.add_argument("--samples", type=int, default=32)
    parser.add_argument("--res-x", type=int, default=1280)
    parser.add_argument("--res-y", type=int, default=720)
    parser.add_argument("--frames", type=int, default=48, help="Frame count for turntable mode.")
    parser.add_argument("--fps", type=int, default=24)
    parser.add_argument("--device", default="AUTO", help="AUTO, OPTIX, CUDA, or CPU.")
    parser.add_argument("--export-glb", action="store_true", help="Export scene.glb for browser 3D preview.")
    parser.add_argument("--save-blend", action="store_true", help="Save scene.blend into output-dir.")
    return parser


def main() -> None:
    args = parse_script_args(build_parser())
    os.makedirs(args.output_dir, exist_ok=True)

    target = (0.0, 0.0, 1.48)
    scene = reset_scene()
    setup_studio_world(scene)
    build_showcase_scene()
    create_studio_lighting(target=target)

    if args.device.upper() == "AUTO":
        device_pref = ("OPTIX", "CUDA", "CPU")
    else:
        device_pref = (args.device.upper(), "CPU")

    configure_cycles(
        scene,
        samples=args.samples,
        res_x=args.res_x,
        res_y=args.res_y,
        device_preference=device_pref,
        fps=args.fps,
    )

    hero_cam = create_camera("HeroCamera", location=(0.0, -7.8, 2.75), target=target, lens=42.0)
    scene.camera = hero_cam

    if args.save_blend:
        blend_path = os.path.join(args.output_dir, "scene.blend")
        bpy.ops.wm.save_as_mainfile(filepath=blend_path)
        print(f"[build_scene] Saved .blend: {blend_path}")

    if args.export_glb:
        export_glb(os.path.join(args.output_dir, "scene.glb"))

    if args.mode == "preview":
        preview_views = [
            ("preview_front.png", (0.0, -7.8, 2.75), 42.0),
            ("preview_angle.png", (5.8, -5.6, 3.35), 42.0),
            ("preview_top.png", (0.0, -2.0, 7.6), 36.0),
        ]
        for filename, location, lens in preview_views:
            cam = create_camera(f"Cam_{filename}", location=location, target=target, lens=lens)
            scene.camera = cam
            scene.render.filepath = os.path.join(args.output_dir, filename)
            bpy.ops.render.render(write_still=True)
            print(f"[build_scene] Rendered {scene.render.filepath}")
        scene.camera = hero_cam

    elif args.mode == "still":
        scene.render.filepath = os.path.join(args.output_dir, "hero.png")
        bpy.ops.render.render(write_still=True)
        print(f"[build_scene] Rendered {scene.render.filepath}")

    elif args.mode == "turntable":
        frames_dir = os.path.join(args.output_dir, "frames")
        os.makedirs(frames_dir, exist_ok=True)
        animate_turntable_camera(scene, hero_cam, target=target, radius=7.8, height=2.75, frames=args.frames)
        scene.render.filepath = os.path.join(frames_dir, "frame_")
        bpy.ops.render.render(animation=True)
        print(f"[build_scene] Rendered {args.frames} turntable frames to {frames_dir}")


if __name__ == "__main__":
    main()
