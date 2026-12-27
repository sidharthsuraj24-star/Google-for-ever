"""Clean-room procedural Blender 5.2 builder for the Northstar GT Rally car (v2 polished).

Uses multi-material face assignments directly on the lofted Subsurf body shell for
flush, zero-gap windshield/rear/side glass and racing stripe livery — plus deeply
recessed 6-spoke rally wheels with visible discs & gold brake calipers.

Coordinate convention inside Blender:
    +Y = forward nose, +X = right side, +Z = up.
    (glTF exporter converts automatically to Three.js: -Z forward, +X right, +Y up.)

Separate pivoted objects preserved for runtime animation:
    BodyShell, Wheel_FL, Wheel_FR, Wheel_RL, Wheel_RR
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
            base_color=(0.74, 0.06, 0.08, 1.0),
            metallic=0.62,
            roughness=0.20,
            coat=1.0,
            coat_roughness=0.03,
        ),
        "accent": make_principled_material(
            "Mat_SnowWhiteAccent",
            base_color=(0.91, 0.94, 0.98, 1.0),
            metallic=0.18,
            roughness=0.22,
            coat=0.90,
            coat_roughness=0.05,
        ),
        "carbon": make_principled_material(
            "Mat_DarkTrim",
            base_color=(0.04, 0.046, 0.056, 1.0),
            metallic=0.28,
            roughness=0.42,
            coat=0.35,
        ),
        "glass": make_principled_material(
            "Mat_TintedGlass",
            base_color=(0.03, 0.06, 0.11, 1.0),
            metallic=0.22,
            roughness=0.04,
            coat=1.0,
            coat_roughness=0.01,
        ),
        "rubber": make_principled_material(
            "Mat_WinterTire",
            base_color=(0.03, 0.032, 0.036, 1.0),
            metallic=0.0,
            roughness=0.84,
        ),
        "rim": make_principled_material(
            "Mat_RallyRim",
            base_color=(0.88, 0.74, 0.42, 1.0),  # Satin Rally Gold
            metallic=0.94,
            roughness=0.22,
        ),
        "drum": make_principled_material(
            "Mat_WheelDrum",
            base_color=(0.05, 0.055, 0.065, 1.0),
            metallic=0.6,
            roughness=0.5,
        ),
        "caliper": make_principled_material(
            "Mat_BrakeCaliper",
            base_color=(0.94, 0.14, 0.10, 1.0),
            metallic=0.35,
            roughness=0.25,
            coat=0.8,
        ),
        "metal": make_principled_material(
            "Mat_BrushedMetal",
            base_color=(0.76, 0.80, 0.86, 1.0),
            metallic=0.96,
            roughness=0.24,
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
            emission_color=(1.0, 0.78, 0.22, 1.0),
            emission_strength=5.5,
        ),
        "taillight": make_principled_material(
            "Mat_Taillight",
            base_color=(0.96, 0.06, 0.04, 1.0),
            roughness=0.12,
            emission_color=(1.0, 0.08, 0.04, 1.0),
            emission_strength=4.5,
        ),
    }


def _build_body_shell(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> bpy.types.Object:
    """Loft a sleek widebody rally coupe with flush multi-material glass & racing stripe."""
    # Slices from rear (-Y) to front (+Y):
    # (y, w_low, w_belt, w_shoulder, w_roof, z_floor, z_belt, z_shoulder, z_roof)
    profiles = [
        (-2.08, 0.76, 0.86, 0.82, 0.62, 0.30, 0.70, 0.92, 0.94),   # 0: Rear fascia
        (-1.84, 0.90, 0.96, 0.92, 0.70, 0.24, 0.74, 0.98, 1.02),   # 1: Rear deck edge
        (-1.32, 0.96, 1.02, 0.98, 0.72, 0.24, 0.76, 1.02, 1.12),   # 2: Rear haunch / base of rear glass
        (-0.82, 0.93, 0.98, 0.92, 0.67, 0.23, 0.78, 0.99, 1.36),   # 3: Rear glass top / C-pillar
        (-0.18, 0.91, 0.95, 0.90, 0.65, 0.22, 0.78, 0.97, 1.41),   # 4: Cabin roof peak / B-pillar
        (0.46,  0.91, 0.95, 0.90, 0.66, 0.22, 0.77, 0.96, 1.37),   # 5: Windshield header
        (0.98,  0.94, 0.98, 0.93, 0.76, 0.23, 0.76, 0.94, 0.96),   # 6: Cowl / base of windshield
        (1.48,  0.95, 0.99, 0.94, 0.74, 0.23, 0.72, 0.88, 0.89),   # 7: Front fender peak
        (1.94,  0.86, 0.90, 0.84, 0.64, 0.22, 0.62, 0.75, 0.76),   # 8: Hood drop
        (2.14,  0.74, 0.77, 0.70, 0.52, 0.24, 0.50, 0.62, 0.63),   # 9: Front nose bumper
    ]

    # Material slots: 0=paint, 1=glass, 2=accent(stripe), 3=carbon(underbody)
    bm = bmesh.new()
    rings = []
    for y, wl, wb, ws, wr, zf, zb, zs, zr in profiles:
        # 12 symmetric cross-section points going around perimeter
        # 0: bottom-center, 1: R rocker, 2: R belt, 3: R shoulder, 4: R roof edge, 5: R stripe edge,
        # 6: top-center? Better: 12 points with narrow center stripe vertices (width ±0.16):
        st = min(0.17, wr * 0.35)
        pts = [
            (0.0, y, zf),            # 0 bottom center
            (wl, y, zf + 0.04),      # 1 R lower sill
            (wb, y, zb),             # 2 R belt
            (ws, y, zs),             # 3 R shoulder (side glass bottom)
            (wr, y, zr),             # 4 R roof edge (side glass top)
            (st, y, zr + 0.025),     # 5 R center stripe edge
            (-st, y, zr + 0.025),    # 6 L center stripe edge
            (-wr, y, zr),            # 7 L roof edge
            (-ws, y, zs),            # 8 L shoulder
            (-wb, y, zb),            # 9 L belt
            (-wl, y, zf + 0.04),     # 10 L lower sill
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(n):
            jn = (j + 1) % n
            face = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            # Assign material slot flush onto the exact lofted skin
            if j in (0, 10):
                face.material_index = 3  # Dark carbon undertray
            elif i == 5 and j in (4, 5, 6):
                face.material_index = 1  # Flush windshield!
            elif i == 2 and j in (4, 5, 6):
                face.material_index = 1  # Flush rear fastback glass!
            elif i in (3, 4) and j in (3, 7):
                face.material_index = 1  # Flush side greenhouse glass!
            elif j == 5 and i in (3, 4, 6, 7, 8):
                face.material_index = 2  # Flush snow-white racing stripe!
            else:
                face.material_index = 0  # Crimson metallic rally paint

    f_rear = bm.faces.new(rings[0][::-1])
    f_rear.material_index = 0
    f_front = bm.faces.new(rings[-1])
    f_front.material_index = 0

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = _link_mesh("BodyShell", bm, None, root)
    body.data.materials.append(mats["paint"])
    body.data.materials.append(mats["glass"])
    body.data.materials.append(mats["accent"])
    body.data.materials.append(mats["carbon"])

    sub = body.modifiers.new("Subsurf", type="SUBSURF")
    sub.levels = 1
    sub.render_levels = 1
    return body


def _add_box(name: str, size: tuple[float, float, float], location: tuple[float, float, float], mat: bpy.types.Material, parent: bpy.types.Object, rotation: tuple[float, float, float] = (0.0, 0.0, 0.0), bevel_width: float = 0.014) -> bpy.types.Object:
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


def _add_wheel_arch(name: str, sx: float, ay: float, mat: bpy.types.Material, parent: bpy.types.Object, is_rear: bool = False) -> bpy.types.Object:
    """Loft a single smooth curved fender flare hugging the upper arc of a wheel."""
    bm = bmesh.new()
    segs = 14
    r_in, r_out = 0.405, 0.468
    x_in = sx * (0.90 if is_rear else 0.86)
    x_out = sx * (1.02 if is_rear else 0.965)
    rings = []
    for k in range(segs + 1):
        ang = math.radians(26 + (k / segs) * 128)
        ca, sa = math.cos(ang), math.sin(ang)
        pts = [
            (x_in,  ay + ca * r_in,  0.37 + sa * r_in),
            (x_out, ay + ca * r_in,  0.37 + sa * r_in),
            (x_out, ay + ca * r_out, 0.37 + sa * r_out),
            (x_in,  ay + ca * r_out, 0.37 + sa * r_out),
        ]
        rings.append([bm.verts.new(p) for p in pts])
    for k in range(segs):
        a, b = rings[k], rings[k + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm.faces.new((a[j], a[jn], b[jn], b[j]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link_mesh(name, bm, mat, parent)


def _build_body_details(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    # Compact tucked front aero splitter & flush recessed intake grille
    _add_box("FrontSplitter", (1.56, 0.24, 0.055), (0.0, 1.94, 0.26), mats["carbon"], root, bevel_width=0.012)
    _add_box("FrontGrille", (0.94, 0.12, 0.16), (0.0, 2.085, 0.40), mats["carbon"], root, bevel_width=0.014)

    # Flush hood vents slightly proud of the curved hood surface (~-11 deg slope)
    for sx in (-1, 1):
        _add_box(f"HoodVent_{'R' if sx > 0 else 'L'}", (0.24, 0.26, 0.036), (sx * 0.37, 1.48, 0.875), mats["carbon"], root, rotation=(math.radians(-11), 0.0, 0.0), bevel_width=0.008)
        # Side mirror
        _add_box(f"MirrorStalk_{'R' if sx > 0 else 'L'}", (0.14, 0.055, 0.036), (sx * 0.88, 0.62, 0.94), mats["carbon"], root, bevel_width=0.008)
        _add_box(f"MirrorCap_{'R' if sx > 0 else 'L'}", (0.14, 0.11, 0.075), (sx * 0.98, 0.60, 0.97), mats["paint"], root, bevel_width=0.018)
        # Tucked side skirt & bonded rally mudflaps
        _add_box(f"SideSkirt_{'R' if sx > 0 else 'L'}", (0.14, 1.88, 0.095), (sx * 0.85, 0.02, 0.27), mats["carbon"], root, bevel_width=0.014)
        _add_box(f"Mudflap_R_{'R' if sx > 0 else 'L'}", (0.27, 0.028, 0.24), (sx * 0.86, -1.73, 0.26), mats["paint"], root, bevel_width=0.006)
        # Smooth continuous wheel-arch fender flares
        for ay, tag in ((1.38, "F"), (-1.34, "R")):
            _add_wheel_arch(f"Arch_{tag}_{'R' if sx > 0 else 'L'}", sx, ay, mats["carbon"], root, is_rear=(tag == "R"))

    # Tucked rear diffuser + dual brushed exhaust tips bonded into rear fascia
    _add_box("RearDiffuser", (1.38, 0.26, 0.15), (0.0, -1.90, 0.33), mats["carbon"], root, bevel_width=0.016)
    for sx in (-1, 1):
        _add_cylinder(f"Exhaust_{'R' if sx > 0 else 'L'}", 0.052, 0.22, 20, (sx * 0.42, -2.01, 0.33), (math.radians(90), 0.0, 0.0), mats["metal"], root)

    # Rally GT Rear Wing Spoiler
    for sx in (-1, 1):
        _add_box(f"SpoilerStrut_{'R' if sx > 0 else 'L'}", (0.052, 0.20, 0.34), (sx * 0.48, -1.80, 1.12), mats["carbon"], root, rotation=(math.radians(-14), 0.0, 0.0), bevel_width=0.008)
        _add_box(f"SpoilerEndplate_{'R' if sx > 0 else 'L'}", (0.032, 0.32, 0.17), (sx * 0.81, -1.85, 1.28), mats["paint"], root, bevel_width=0.006)
    _add_box("SpoilerBlade", (1.64, 0.26, 0.045), (0.0, -1.85, 1.28), mats["carbon"], root, rotation=(math.radians(8), 0.0, 0.0), bevel_width=0.01)

    # Planted low-profile roof rack + stanchions + LED lightbar seated onto curved cabin roof
    for sx in (-1, 1):
        _add_box(f"RoofRail_{'R' if sx > 0 else 'L'}", (0.042, 0.72, 0.038), (sx * 0.42, -0.06, 1.405), mats["carbon"], root, bevel_width=0.008)
        for ry in (0.24, -0.36):
            _add_box(f"RoofFoot_{'R' if sx > 0 else 'L'}_{'F' if ry > 0 else 'R'}", (0.048, 0.08, 0.12), (sx * 0.42, ry, 1.35), mats["carbon"], root, bevel_width=0.008)
    _add_box("RoofCross_F", (0.88, 0.055, 0.036), (0.0, 0.24, 1.42), mats["carbon"], root, bevel_width=0.008)
    _add_box("RoofCross_R", (0.88, 0.055, 0.036), (0.0, -0.36, 1.42), mats["carbon"], root, bevel_width=0.008)
    _add_box("LightbarHousing", (0.84, 0.085, 0.068), (0.0, 0.28, 1.455), mats["carbon"], root, bevel_width=0.01)
    _add_box("Lightbar", (0.76, 0.028, 0.044), (0.0, 0.325, 1.455), mats["headlight"], root, bevel_width=0.005)

    # Crisp flush headlights, amber rally fog lamps, and full-width tail light bar
    for sx in (-1, 1):
        _add_box(f"Headlight_{'R' if sx > 0 else 'L'}", (0.29, 0.09, 0.078), (sx * 0.51, 2.075, 0.575), mats["headlight"], root, rotation=(math.radians(-6), 0.0, sx * math.radians(-16)), bevel_width=0.012)
        _add_cylinder(f"Foglight_{'R' if sx > 0 else 'L'}", 0.064, 0.075, 20, (sx * 0.22, 2.115, 0.415), (math.radians(90), 0.0, 0.0), mats["foglight"], root)
    _add_box("TaillightBar", (1.36, 0.08, 0.072), (0.0, -2.045, 0.735), mats["taillight"], root, bevel_width=0.012)


def _build_wheel(name: str, location: tuple[float, float, float], mats: dict[str, bpy.types.Material], root: bpy.types.Object, is_right: bool) -> bpy.types.Object:
    """Create a deep-dish 6-spoke rally gold wheel with hollow tire opening revealing rotor & red caliper."""
    pivot = bpy.data.objects.new(name, None)
    pivot.empty_display_size = 0.2
    pivot.location = location
    bpy.context.collection.objects.link(pivot)
    pivot.parent = root

    radius = 0.37
    width = 0.28
    rot_y90 = (0.0, math.radians(90), 0.0)
    side = 1.0 if is_right else -1.0

    # Hollow annular winter rubber tire (leaves the center rim opening completely transparent!)
    bm_tire = bmesh.new()
    segs = 32
    r_inner = radius * 0.65
    r_outer = radius
    r_edge = radius - 0.022
    hw = width * 0.5
    hw_bevel = hw - 0.028
    profile = [
        (-hw,        r_inner),
        (-hw,        r_edge),
        (-hw_bevel,  r_outer),
        (hw_bevel,   r_outer),
        (hw,         r_edge),
        (hw,         r_inner),
    ]
    rings = []
    for i in range(segs):
        ang = (i / segs) * math.tau
        ca, sa = math.cos(ang), math.sin(ang)
        rings.append([bm_tire.verts.new((px, pr * ca, pr * sa)) for px, pr in profile])
    pn = len(profile)
    for i in range(segs):
        ni = (i + 1) % segs
        for j in range(pn):
            jn = (j + 1) % pn
            bm_tire.faces.new((rings[i][j], rings[ni][j], rings[ni][jn], rings[i][jn]))
    bmesh.ops.recalc_face_normals(bm_tire, faces=bm_tire.faces)
    _link_mesh(f"{name}_Tire", bm_tire, mats["rubber"], pivot)

    # Dark inner barrel pushed deep inside so steel rotor & red caliper stand clearly in front
    _add_cylinder(f"{name}_Drum", radius * 0.655, width * 0.40, 24, (-side * 0.072, 0.0, 0.0), rot_y90, mats["drum"], pivot)

    # Outer gold lip ring (torus so center stays hollowed out!)
    bm_lip = bmesh.new()
    major = radius * 0.66
    minor = 0.024
    maj_seg, min_seg = 28, 12
    ring_verts = []
    for i in range(maj_seg):
        a = (i / maj_seg) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        sub = []
        for j in range(min_seg):
            b = (j / min_seg) * math.tau
            cb, sb = math.cos(b), math.sin(b)
            r = major + minor * cb
            sub.append(bm_lip.verts.new((side * (width * 0.44 + minor * sb), r * ca, r * sa)))
        ring_verts.append(sub)
    for i in range(maj_seg):
        ni = (i + 1) % maj_seg
        for j in range(min_seg):
            nj = (j + 1) % min_seg
            bm_lip.faces.new((ring_verts[i][j], ring_verts[ni][j], ring_verts[ni][nj], ring_verts[i][nj]))
    bmesh.ops.recalc_face_normals(bm_lip, faces=bm_lip.faces)
    _link_mesh(f"{name}_Lip", bm_lip, mats["rim"], pivot)

    # Brake disc & bright red rally caliper sitting cleanly in front of the dark inner barrel
    _add_cylinder(f"{name}_Disc", radius * 0.50, 0.028, 24, (side * 0.025, 0.0, 0.0), rot_y90, mats["metal"], pivot)
    _add_box(f"{name}_Caliper", (0.048, 0.125, 0.18), (side * 0.068, -0.135, 0.055), mats["caliper"], pivot, bevel_width=0.01)

    # 6 crisp outward rally spokes proud of the rotor & caliper
    for i in range(6):
        ang = i * (math.pi / 3.0)
        sy = math.cos(ang) * radius * 0.34
        sz = math.sin(ang) * radius * 0.34
        _add_box(
            f"{name}_Spoke{i}",
            (0.036, 0.048, radius * 0.62),
            (side * (width * 0.44), sy, sz),
            mats["rim"],
            pivot,
            rotation=(ang + math.pi / 2.0, 0.0, 0.0),
            bevel_width=0.008,
        )

    # Center lock hub cap
    _add_cylinder(f"{name}_Hub", 0.072, 0.055, 16, (side * (width * 0.46), 0.0, 0.0), rot_y90, mats["carbon"], pivot)
    return pivot


def build_northstar_car() -> bpy.types.Object:
    root = bpy.data.objects.new("Northstar_GT_Rally", None)
    bpy.context.collection.objects.link(root)

    mats = _make_materials()
    _build_body_shell(mats, root)
    _build_body_details(mats, root)

    _build_wheel("Wheel_FL", (-0.90, 1.38, 0.37), mats, root, is_right=False)
    _build_wheel("Wheel_FR", (0.90, 1.38, 0.37), mats, root, is_right=True)
    _build_wheel("Wheel_RL", (-0.92, -1.34, 0.37), mats, root, is_right=False)
    _build_wheel("Wheel_RR", (0.92, -1.34, 0.37), mats, root, is_right=True)
    return root


def _build_snow_stage() -> None:
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=12, y_segments=12, size=18.0)
    snow_mat = make_principled_material("Stage_SnowFloor", base_color=(0.76, 0.83, 0.92, 1.0), roughness=0.62, coat=0.18)
    _link_mesh("Stage_SnowFloor", bm, snow_mat)


def _export_car_glb(filepath: str, root: bpy.types.Object) -> None:
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")

    def select_tree(obj: bpy.types.Object) -> None:
        obj.select_set(True)
        for child in obj.children:
            select_tree(child)

    select_tree(root)
    bpy.ops.export_scene.gltf(filepath=filepath, export_format="GLB", use_selection=True, export_apply=True, export_yup=True)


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
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.output_dir, "northstar_gt_rally.blend"))
    if args.export_glb:
        _export_car_glb(os.path.join(args.output_dir, "northstar_gt_rally.glb"), car_root)

    _build_snow_stage()
    setup_studio_world(scene, top_color=(0.08, 0.16, 0.30, 1.0), bottom_color=(0.30, 0.38, 0.50, 1.0), strength=1.1)
    target = (0.0, 0.0, 0.72)
    create_area_light("KeySun", (6.5, 5.2, 5.6), target, energy=560.0, color=(1.0, 0.96, 0.90), size=3.4)
    create_area_light("SkyFill", (-6.2, 3.0, 3.8), target, energy=240.0, color=(0.68, 0.84, 1.0), size=5.0)
    create_area_light("BackRim", (-2.0, -6.5, 3.2), target, energy=360.0, color=(0.76, 0.88, 1.0), size=3.2)

    pref = ("OPTIX", "CUDA", "CPU") if args.device.upper() == "AUTO" else (args.device.upper(), "CPU")
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=pref, fps=args.fps)

    hero_cam = create_camera("HeroCamera", (4.7, 5.0, 1.75), target, lens=45.0)
    scene.camera = hero_cam

    if args.mode == "preview":
        views = [
            ("preview_front.png", (4.7, 5.0, 1.75), 45.0),
            ("preview_angle.png", (-4.9, -4.5, 1.85), 44.0),
            ("preview_top.png", (0.0, 1.4, 7.6), 38.0),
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
