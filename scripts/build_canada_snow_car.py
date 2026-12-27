"""Clean-room procedural Blender 5.2 builder for the Northstar GT Rally car.

Designed specifically for the Canada Snow open-world rally & drift game.
Coordinate convention inside Blender:
    +Y = forward nose, +X = right side, +Z = up.
    (glTF exporter converts automatically to Three.js: -Z forward, +X right, +Y up.)

Separate pivoted objects are preserved for runtime animation:
    BodyShell, Wheel_FL, Wheel_FR, Wheel_RL, Wheel_RR, Headlights, Taillights, Lightbar
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from blender_utils import (  # noqa: E402
    animate_turntable_camera,
    configure_cycles,
    create_area_light,
    create_camera,
    make_principled_material,
    parse_script_args,
    reset_scene,
    setup_studio_world,
)


def _set_smooth(obj: bpy.types.Object) -> None:
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def _link_mesh(name: str, bm: bmesh.types.BMesh, material: bpy.types.Material | None = None, parent: bpy.types.Object | None = None) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    _set_smooth(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def _make_materials() -> dict[str, bpy.types.Material]:
    return {
        "paint": make_principled_material(
            "Mat_RallyPaint",
            base_color=(0.76, 0.08, 0.09, 1.0),  # Canadian Crimson Rally Red
            metallic=0.58,
            roughness=0.22,
            coat=1.0,
            coat_roughness=0.04,
        ),
        "accent": make_principled_material(
            "Mat_SnowWhiteAccent",
            base_color=(0.90, 0.93, 0.97, 1.0),
            metallic=0.18,
            roughness=0.24,
            coat=0.85,
            coat_roughness=0.06,
        ),
        "carbon": make_principled_material(
            "Mat_DarkTrim",
            base_color=(0.045, 0.052, 0.062, 1.0),
            metallic=0.25,
            roughness=0.46,
            coat=0.30,
        ),
        "glass": make_principled_material(
            "Mat_TintedGlass",
            base_color=(0.04, 0.08, 0.13, 1.0),
            metallic=0.12,
            roughness=0.06,
            coat=1.0,
            coat_roughness=0.02,
        ),
        "rubber": make_principled_material(
            "Mat_WinterTire",
            base_color=(0.032, 0.034, 0.038, 1.0),
            metallic=0.0,
            roughness=0.84,
        ),
        "rim": make_principled_material(
            "Mat_RallyRim",
            base_color=(0.86, 0.80, 0.62, 1.0),  # Satin Rally Gold/Bronze
            metallic=0.92,
            roughness=0.24,
        ),
        "caliper": make_principled_material(
            "Mat_BrakeCaliper",
            base_color=(0.94, 0.68, 0.06, 1.0),
            metallic=0.35,
            roughness=0.28,
            coat=0.7,
        ),
        "metal": make_principled_material(
            "Mat_BrushedMetal",
            base_color=(0.74, 0.78, 0.84, 1.0),
            metallic=0.95,
            roughness=0.26,
        ),
        "headlight": make_principled_material(
            "Mat_Headlight",
            base_color=(0.95, 0.98, 1.0, 1.0),
            roughness=0.08,
            emission_color=(0.88, 0.95, 1.0, 1.0),
            emission_strength=6.0,
        ),
        "foglight": make_principled_material(
            "Mat_Foglight",
            base_color=(1.0, 0.86, 0.42, 1.0),
            roughness=0.1,
            emission_color=(1.0, 0.78, 0.25, 1.0),
            emission_strength=5.5,
        ),
        "taillight": make_principled_material(
            "Mat_Taillight",
            base_color=(0.95, 0.06, 0.04, 1.0),
            roughness=0.12,
            emission_color=(1.0, 0.08, 0.04, 1.0),
            emission_strength=5.0,
        ),
    }


def _build_body_shell(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> bpy.types.Object:
    """Loft a widebody fastback rally coupe silhouette with wheel-arch clearance and crisp bevels."""
    # Each slice: (y_pos, half_w_low, half_w_belt, half_w_roof, z_floor, z_belt, z_shoulder, z_roof)
    profiles = [
        (-2.12, 0.74, 0.84, 0.62, 0.30, 0.76, 0.95, 0.98),   # Rear bumper / diffuser lip
        (-1.88, 0.90, 0.96, 0.70, 0.24, 0.84, 1.01, 1.05),   # Rear deck corner
        (-1.38, 0.96, 1.02, 0.72, 0.24, 0.88, 1.04, 1.18),   # Rear haunch over axle
        (-0.82, 0.92, 0.98, 0.66, 0.23, 0.88, 1.02, 1.38),   # Fastback C-pillar
        (-0.15, 0.90, 0.94, 0.65, 0.22, 0.86, 1.00, 1.43),   # Cabin peak / B-pillar
        (0.55,  0.90, 0.94, 0.68, 0.22, 0.85, 0.99, 1.39),   # Windshield header
        (1.02,  0.93, 0.97, 0.78, 0.23, 0.84, 0.97, 0.97),   # Base of windshield / cowl
        (1.48,  0.94, 0.98, 0.76, 0.23, 0.79, 0.90, 0.90),   # Front fender swell
        (1.94,  0.86, 0.90, 0.68, 0.22, 0.68, 0.79, 0.79),   # Hood drop / nose
        (2.18,  0.74, 0.76, 0.56, 0.24, 0.56, 0.66, 0.66),   # Front bumper nose cone
    ]

    bm = bmesh.new()
    rings = []
    for y, wl, wb, wr, zf, zb, zs, zr in profiles:
        # 10-point symmetric cross-section going counter-clockwise looking from +Y
        pts = [
            (0.0, y, zf),
            (wl, y, zf + 0.04),
            (wb, y, zb),
            (wb * 0.96, y, zs),
            (wr, y, zr),
            (0.0, y, zr + 0.03),
            (-wr, y, zr),
            (-wb * 0.96, y, zs),
            (-wb, y, zb),
            (-wl, y, zf + 0.04),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(n):
            jn = (j + 1) % n
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    # Cap rear and front
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = _link_mesh("BodyShell", bm, mats["paint"], root)

    # Gentle subdivision + bevel modifier for crisp automotive reflections
    sub = body.modifiers.new("Subsurf", type="SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    return body


def _add_box(name: str, size: tuple[float, float, float], location: tuple[float, float, float], mat: bpy.types.Material, parent: bpy.types.Object, rotation: tuple[float, float, float] = (0.0, 0.0, 0.0), bevel_width: float = 0.018) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((size[0], size[1], size[2], 1.0)))
    if bevel_width > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel_width, segments=2, affect="EDGES", clamp_overlap=True)
    obj = _link_mesh(name, bm, mat, parent)
    obj.location = location
    obj.rotation_euler = rotation
    return obj


def _add_cylinder(name: str, radius: float, depth: float, segments: int, location: tuple[float, float, float], rotation: tuple[float, float, float], mat: bpy.types.Material, parent: bpy.types.Object) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius,
        radius2=radius,
        depth=depth,
    )
    obj = _link_mesh(name, bm, mat, parent)
    obj.location = location
    obj.rotation_euler = rotation
    return obj


def _build_body_details(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    # Racing hood stripe & roof accent (white rally livery)
    _add_box("LiveryStripe_Hood", (0.28, 1.08, 0.025), (0.0, 1.48, 0.90), mats["accent"], root, rotation=(math.radians(15), 0.0, 0.0), bevel_width=0.008)
    _add_box("LiveryStripe_Roof", (0.28, 1.12, 0.028), (0.0, 0.14, 1.445), mats["accent"], root, bevel_width=0.008)

    # Tinted windshield, rear glass, and side glass inlays (slightly proud of body contour)
    _add_box("Windshield", (1.36, 0.62, 0.04), (0.0, 0.78, 1.19), mats["glass"], root, rotation=(math.radians(40), 0.0, 0.0), bevel_width=0.01)
    _add_box("RearWindow", (1.28, 0.78, 0.04), (0.0, -1.04, 1.24), mats["glass"], root, rotation=(math.radians(-28), 0.0, 0.0), bevel_width=0.01)
    for sx in (-1, 1):
        _add_box(f"SideWindow_{'R' if sx > 0 else 'L'}", (0.06, 1.28, 0.34), (sx * 0.80, -0.08, 1.18), mats["glass"], root, rotation=(0.0, sx * math.radians(-18), 0.0), bevel_width=0.012)
        # Side mirror
        _add_box(f"MirrorStalk_{'R' if sx > 0 else 'L'}", (0.14, 0.06, 0.04), (sx * 0.94, 0.62, 0.96), mats["carbon"], root, bevel_width=0.008)
        _add_box(f"MirrorCap_{'R' if sx > 0 else 'L'}", (0.15, 0.12, 0.085), (sx * 1.03, 0.60, 0.99), mats["paint"], root, bevel_width=0.018)
        # Widebody side skirts + mudflaps
        _add_box(f"SideSkirt_{'R' if sx > 0 else 'L'}", (0.12, 1.88, 0.10), (sx * 0.94, 0.0, 0.23), mats["carbon"], root, bevel_width=0.012)
        _add_box(f"Mudflap_R_{'R' if sx > 0 else 'L'}", (0.30, 0.025, 0.22), (sx * 0.88, -1.78, 0.24), mats["paint"], root, bevel_width=0.005)
        # Fender arch flare accents (clear of tires)
        for ay, tag in ((1.38, "F"), (-1.34, "R")):
            _add_box(f"ArchFlare_{tag}_{'R' if sx > 0 else 'L'}", (0.12, 0.84, 0.14), (sx * 0.98, ay, 0.66), mats["carbon"], root, bevel_width=0.02)

    # Front aero splitter, intake grille, and twin hood vents
    _add_box("FrontSplitter", (1.84, 0.40, 0.055), (0.0, 2.08, 0.20), mats["carbon"], root, bevel_width=0.01)
    _add_box("FrontGrille", (1.06, 0.08, 0.20), (0.0, 2.15, 0.41), mats["carbon"], root, bevel_width=0.01)
    for sx in (-1, 1):
        _add_box(f"HoodVent_{'R' if sx > 0 else 'L'}", (0.28, 0.30, 0.03), (sx * 0.36, 1.56, 0.86), mats["carbon"], root, rotation=(math.radians(15), 0.0, 0.0), bevel_width=0.006)

    # Rear diffuser + dual exhaust pipes
    _add_box("RearDiffuser", (1.68, 0.24, 0.16), (0.0, -2.06, 0.28), mats["carbon"], root, bevel_width=0.015)
    for sx in (-1, 1):
        _add_cylinder(f"Exhaust_{'R' if sx > 0 else 'L'}", 0.055, 0.22, 20, (sx * 0.44, -2.18, 0.29), (math.radians(90), 0.0, 0.0), mats["metal"], root)

    # Rally GT Rear Wing Spoiler
    for sx in (-1, 1):
        _add_box(f"SpoilerStrut_{'R' if sx > 0 else 'L'}", (0.05, 0.22, 0.34), (sx * 0.48, -1.90, 1.18), mats["carbon"], root, rotation=(math.radians(-14), 0.0, 0.0), bevel_width=0.008)
        _add_box(f"SpoilerEndplate_{'R' if sx > 0 else 'L'}", (0.035, 0.36, 0.20), (sx * 0.86, -1.95, 1.34), mats["paint"], root, bevel_width=0.006)
    _add_box("SpoilerBlade", (1.74, 0.30, 0.048), (0.0, -1.95, 1.34), mats["carbon"], root, rotation=(math.radians(8), 0.0, 0.0), bevel_width=0.01)

    # Roof rally rack + LED light bar housing
    for sx in (-1, 1):
        _add_box(f"RoofRail_{'R' if sx > 0 else 'L'}", (0.045, 0.96, 0.045), (sx * 0.46, 0.08, 1.48), mats["carbon"], root, bevel_width=0.008)
    _add_box("RoofCross_F", (0.98, 0.06, 0.04), (0.0, 0.48, 1.50), mats["carbon"], root, bevel_width=0.008)
    _add_box("RoofCross_R", (0.98, 0.06, 0.04), (0.0, -0.32, 1.50), mats["carbon"], root, bevel_width=0.008)
    _add_box("LightbarHousing", (0.92, 0.11, 0.085), (0.0, 0.56, 1.53), mats["carbon"], root, bevel_width=0.01)
    _add_box("Lightbar", (0.84, 0.03, 0.055), (0.0, 0.615, 1.53), mats["headlight"], root, bevel_width=0.006)

    # Glowing Headlights, Amber Rally Fog Lamps, and Full-Width Tail Light Bar
    for sx in (-1, 1):
        _add_box(f"Headlight_{'R' if sx > 0 else 'L'}", (0.34, 0.09, 0.095), (sx * 0.60, 2.13, 0.60), mats["headlight"], root, rotation=(math.radians(8), 0.0, sx * math.radians(-14)), bevel_width=0.012)
        _add_cylinder(f"Foglight_{'R' if sx > 0 else 'L'}", 0.075, 0.07, 20, (sx * 0.24, 2.19, 0.43), (math.radians(90), 0.0, 0.0), mats["foglight"], root)
    _add_box("TaillightBar", (1.58, 0.07, 0.085), (0.0, -2.10, 0.78), mats["taillight"], root, bevel_width=0.012)


def _build_wheel(name: str, location: tuple[float, float, float], mats: dict[str, bpy.types.Material], root: bpy.types.Object, is_right: bool) -> bpy.types.Object:
    """Create a pivoted wheel assembly whose local origin sits cleanly at the axle center."""
    wheel_pivot = bpy.data.objects.new(name, None)
    wheel_pivot.empty_display_size = 0.2
    wheel_pivot.location = location
    bpy.context.collection.objects.link(wheel_pivot)
    wheel_pivot.parent = root

    radius = 0.37
    width = 0.28
    rot_y90 = (0.0, math.radians(90), 0.0)

    # Winter tire torus-like beveled cylinder
    bm_tire = bmesh.new()
    bmesh.ops.create_cone(bm_tire, cap_ends=True, cap_tris=False, segments=32, radius1=radius, radius2=radius, depth=width)
    bmesh.ops.bevel(bm_tire, geom=list(bm_tire.edges), offset=0.045, segments=3, affect="EDGES", clamp_overlap=True)
    tire = _link_mesh(f"{name}_Tire", bm_tire, mats["rubber"], wheel_pivot)
    tire.rotation_euler = rot_y90

    # Deep alloy rim barrel
    side = 1.0 if is_right else -1.0
    rim = _add_cylinder(f"{name}_Rim", radius * 0.65, width * 0.94, 24, (side * 0.01, 0.0, 0.0), rot_y90, mats["rim"], wheel_pivot)

    # 6 rally spokes
    for i in range(6):
        ang = i * (math.pi / 3.0)
        sy = math.cos(ang) * radius * 0.32
        sz = math.sin(ang) * radius * 0.32
        spoke = _add_box(f"{name}_Spoke{i}", (0.04, 0.055, radius * 0.62), (side * (width * 0.42), sy, sz), mats["rim"], wheel_pivot, rotation=(ang + math.pi / 2.0, 0.0, 0.0), bevel_width=0.008)

    # Center hub cap
    _add_cylinder(f"{name}_Hub", 0.075, 0.06, 16, (side * (width * 0.45), 0.0, 0.0), rot_y90, mats["carbon"], wheel_pivot)

    # Brake disc & gold caliper tucked slightly inboard
    _add_cylinder(f"{name}_Disc", radius * 0.48, 0.04, 20, (-side * 0.02, 0.0, 0.0), rot_y90, mats["metal"], wheel_pivot)
    _add_box(f"{name}_Caliper", (0.08, 0.14, 0.18), (side * 0.04, -0.14, 0.05), mats["caliper"], wheel_pivot, bevel_width=0.012)
    return wheel_pivot


def build_northstar_car() -> bpy.types.Object:
    root = bpy.data.objects.new("Northstar_GT_Rally", None)
    bpy.context.collection.objects.link(root)

    mats = _make_materials()
    _build_body_shell(mats, root)
    _build_body_details(mats, root)

    # Wheel positions resting flush on Z=0 (radius = 0.37)
    _build_wheel("Wheel_FL", (-0.92, 1.38, 0.37), mats, root, is_right=False)
    _build_wheel("Wheel_FR", (0.92, 1.38, 0.37), mats, root, is_right=True)
    _build_wheel("Wheel_RL", (-0.94, -1.34, 0.37), mats, root, is_right=False)
    _build_wheel("Wheel_RR", (0.94, -1.34, 0.37), mats, root, is_right=True)
    return root


def _build_snow_stage() -> None:
    """Create a frosty alpine studio floor for Cycles preview renders (excluded from .glb export)."""
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=12, y_segments=12, size=18.0)
    snow_mat = make_principled_material(
        "Stage_SnowFloor",
        base_color=(0.76, 0.83, 0.92, 1.0),
        metallic=0.0,
        roughness=0.62,
        coat=0.18,
    )
    stage = _link_mesh("Stage_SnowFloor", bm, snow_mat)
    stage.location = (0.0, 0.0, 0.0)


def _export_car_glb(filepath: str, root: bpy.types.Object) -> None:
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")

    def select_tree(obj: bpy.types.Object) -> None:
        obj.select_set(True)
        for child in obj.children:
            select_tree(child)

    select_tree(root)
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
    )
    print(f"[build_canada_snow_car] Exported GLB: {filepath}")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser()
    p.add_argument("--output-dir", default="outputs")
    p.add_argument("--mode", choices=["preview", "still", "turntable"], default="preview")
    p.add_argument("--samples", type=int, default=24)
    p.add_argument("--res-x", type=int, default=800)
    p.add_argument("--res-y", type=int, default=450)
    p.add_argument("--frames", type=int, default=24)
    p.add_argument("--fps", type=int, default=24)
    p.add_argument("--device", default="AUTO")
    p.add_argument("--export-glb", action="store_true")
    p.add_argument("--save-blend", action="store_true")
    return p


def main() -> None:
    args = parse_script_args(build_parser())
    os.makedirs(args.output_dir, exist_ok=True)

    scene = reset_scene()
    car_root = build_northstar_car()

    if args.save_blend:
        blend_path = os.path.join(args.output_dir, "northstar_gt_rally.blend")
        bpy.ops.wm.save_as_mainfile(filepath=blend_path)
        print(f"[build_canada_snow_car] Saved .blend: {blend_path}")

    if args.export_glb:
        _export_car_glb(os.path.join(args.output_dir, "northstar_gt_rally.glb"), car_root)

    # Add alpine studio stage & crisp winter sky lighting only for Cycles preview renders
    _build_snow_stage()
    setup_studio_world(scene, top_color=(0.08, 0.16, 0.30, 1.0), bottom_color=(0.30, 0.38, 0.50, 1.0), strength=1.1)
    target = (0.0, 0.0, 0.72)
    create_area_light("KeySun", (6.5, 5.2, 5.6), target, energy=560.0, color=(1.0, 0.96, 0.90), size=3.4)
    create_area_light("SkyFill", (-6.2, 3.0, 3.8), target, energy=240.0, color=(0.68, 0.84, 1.0), size=5.0)
    create_area_light("BackRim", (-2.0, -6.5, 3.2), target, energy=360.0, color=(0.76, 0.88, 1.0), size=3.2)

    pref = ("OPTIX", "CUDA", "CPU") if args.device.upper() == "AUTO" else (args.device.upper(), "CPU")
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=pref, fps=args.fps)

    hero_cam = create_camera("HeroCamera", (4.5, 5.1, 1.85), target, lens=45.0)
    scene.camera = hero_cam

    if args.mode == "preview":
        views = [
            ("preview_front.png", (4.5, 5.1, 1.85), 45.0),
            ("preview_angle.png", (-4.8, -4.6, 1.95), 44.0),
            ("preview_top.png", (0.0, 1.4, 7.2), 38.0),
        ]
        for fname, loc, lens in views:
            cam = create_camera(f"Cam_{fname}", loc, target, lens=lens)
            scene.camera = cam
            scene.render.filepath = os.path.join(args.output_dir, fname)
            bpy.ops.render.render(write_still=True)
    elif args.mode == "still":
        scene.render.filepath = os.path.join(args.output_dir, "hero.png")
        bpy.ops.render.render(write_still=True)
    elif args.mode == "turntable":
        frames_dir = os.path.join(args.output_dir, "frames")
        os.makedirs(frames_dir, exist_ok=True)
        animate_turntable_camera(scene, hero_cam, target=target, radius=6.4, height=2.0, frames=args.frames)
        scene.render.filepath = os.path.join(frames_dir, "frame_")
        bpy.ops.render.render(animation=True)


if __name__ == "__main__":
    main()
