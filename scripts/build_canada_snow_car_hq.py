"""Clean-room HQ Blender 5.2 builder for Northstar GT-R Rally (sculpted widebody coupe).

Features:
- 18-station sculpted Subsurf-2 widebody shell with recessed wheel-arch flare framing
- Transparent tinted glass cockpit revealing interior seats, dash screen, steering wheel,
  tubular rally roll cage, and mid-rear engine plenum under fastback glass
- Sculpted side air intakes with cooling strakes, hood louvers, front splitter + canards,
  swan-neck carbon GT wing, 5-strake rear diffuser, quad titanium exhaust tips, and WRC mudflaps
- Hollow treaded winter tires, 5 Y-spoke (10-spoke) satin-gold forged wheels, perforated rotors,
  oversized red 6-piston calipers, and center-lock nuts
- Bakes a soft top-down Cycles contact shadow PNG (northstar_shadow.png) for runtime grounding

Separate pivots preserved for Three.js animation:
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
    parse_script_args,
    reset_scene,
    setup_studio_world,
)


def _mat(
    name: str,
    base_color=(0.8, 0.8, 0.8, 1.0),
    metallic=0.0,
    roughness=0.5,
    coat=0.0,
    coat_roughness=0.03,
    alpha=1.0,
    emission_color=None,
    emission_strength=0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if alpha < 1.0:
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    if emission_color is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission_color
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def _link(name: str, bm: bmesh.types.BMesh, material: bpy.types.Material | None = None, parent: bpy.types.Object | None = None, smooth: bool = True) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    if smooth:
        for poly in obj.data.polygons:
            poly.use_smooth = True
    if parent is not None:
        obj.parent = parent
    return obj


def _box(name: str, size, loc, mat, parent, rot=(0.0, 0.0, 0.0), bevel=0.012, smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Diagonal((size[0], size[1], size[2], 1.0)))
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)
    obj = _link(name, bm, mat, parent, smooth=smooth)
    obj.location = loc
    obj.rotation_euler = rot
    return obj


def _cyl(name: str, r1, r2, depth, segs, loc, rot, mat, parent):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    obj = _link(name, bm, mat, parent)
    obj.location = loc
    obj.rotation_euler = rot
    return obj


def _make_materials() -> dict[str, bpy.types.Material]:
    return {
        "paint": _mat("Mat_RallyCrimson", (0.76, 0.055, 0.075, 1.0), metallic=0.68, roughness=0.16, coat=1.0, coat_roughness=0.02),
        "accent": _mat("Mat_IceWhiteStripe", (0.92, 0.95, 0.99, 1.0), metallic=0.22, roughness=0.18, coat=0.95, coat_roughness=0.03),
        "carbon": _mat("Mat_CarbonWeave", (0.032, 0.036, 0.045, 1.0), metallic=0.35, roughness=0.34, coat=0.55, coat_roughness=0.08),
        "glass": _mat("Mat_CockpitGlass", (0.04, 0.08, 0.14, 1.0), metallic=0.15, roughness=0.03, coat=1.0, coat_roughness=0.01, alpha=0.40),
        "interior": _mat("Mat_Alcantara", (0.05, 0.052, 0.06, 1.0), metallic=0.0, roughness=0.88),
        "seat_red": _mat("Mat_SeatAccent", (0.72, 0.08, 0.08, 1.0), metallic=0.0, roughness=0.72),
        "cage": _mat("Mat_RollCage", (0.86, 0.88, 0.92, 1.0), metallic=0.75, roughness=0.28),
        "dash_glow": _mat("Mat_DashTelemetry", (0.12, 0.78, 1.0, 1.0), roughness=0.1, emission_color=(0.18, 0.82, 1.0, 1.0), emission_strength=3.2),
        "engine_red": _mat("Mat_EngineValve", (0.82, 0.06, 0.06, 1.0), metallic=0.6, roughness=0.28),
        "rubber": _mat("Mat_StuddedTire", (0.025, 0.027, 0.032, 1.0), metallic=0.0, roughness=0.86),
        "gold": _mat("Mat_ForgedGold", (0.90, 0.74, 0.36, 1.0), metallic=0.95, roughness=0.19),
        "silver": _mat("Mat_MachinedAlloy", (0.80, 0.84, 0.90, 1.0), metallic=0.96, roughness=0.18),
        "rotor": _mat("Mat_BrakeRotor", (0.58, 0.62, 0.68, 1.0), metallic=0.94, roughness=0.30),
        "drum": _mat("Mat_InnerBarrel", (0.04, 0.045, 0.055, 1.0), metallic=0.65, roughness=0.50),
        "caliper": _mat("Mat_BremboRed", (0.96, 0.11, 0.08, 1.0), metallic=0.35, roughness=0.20, coat=0.9),
        "headlight": _mat("Mat_HeadlightDRL", (0.96, 0.99, 1.0, 1.0), roughness=0.05, emission_color=(0.86, 0.95, 1.0, 1.0), emission_strength=8.5),
        "fog": _mat("Mat_RallyFogAmber", (1.0, 0.82, 0.32, 1.0), roughness=0.08, emission_color=(1.0, 0.72, 0.16, 1.0), emission_strength=6.5),
        "taillight": _mat("Mat_TaillightLED", (0.98, 0.06, 0.04, 1.0), roughness=0.08, emission_color=(1.0, 0.07, 0.04, 1.0), emission_strength=6.0),
    }


def _build_body_shell(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> bpy.types.Object:
    # 16 longitudinal stations for sharp widebody super-rally proportions:
    # (y, w_low, w_belt, w_shoulder, w_roof, z_floor, z_belt, z_shoulder, z_roof)
    profiles = [
        (-2.14, 0.80, 0.88, 0.84, 0.64, 0.28, 0.66, 0.90, 0.91),   # 0 rear tail tip
        (-1.98, 0.96, 1.02, 0.96, 0.72, 0.22, 0.72, 0.96, 0.99),   # 1 rear fascia (crisp wide!)
        (-1.66, 1.04, 1.09, 1.04, 0.74, 0.21, 0.75, 1.01, 1.07),   # 2 rear haunch peak
        (-1.34, 1.05, 1.10, 1.04, 0.72, 0.20, 0.77, 1.02, 1.14),   # 3 rear axle arch
        (-0.98, 0.97, 1.02, 0.95, 0.68, 0.19, 0.76, 0.99, 1.29),   # 4 fastback deck / rear glass
        (-0.58, 0.92, 0.95, 0.89, 0.64, 0.19, 0.75, 0.95, 1.37),   # 5 B-pillar
        (-0.14, 0.90, 0.93, 0.88, 0.62, 0.19, 0.75, 0.93, 1.38),   # 6 cabin roof peak
        (0.32,  0.90, 0.93, 0.88, 0.62, 0.19, 0.74, 0.92, 1.35),   # 7 windshield header
        (0.68,  0.92, 0.97, 0.90, 0.68, 0.19, 0.74, 0.91, 1.14),   # 8 A-pillar mid
        (1.00,  0.97, 1.01, 0.96, 0.75, 0.20, 0.73, 0.89, 0.90),   # 9 cowl / base of windshield
        (1.38,  1.01, 1.06, 1.00, 0.74, 0.20, 0.71, 0.87, 0.83),   # 10 front fender crown (center dipped!)
        (1.70,  0.96, 1.00, 0.94, 0.68, 0.20, 0.65, 0.79, 0.74),   # 11 hood taper
        (1.98,  0.88, 0.92, 0.84, 0.59, 0.21, 0.56, 0.67, 0.64),   # 12 nose drop
        (2.14,  0.76, 0.80, 0.72, 0.49, 0.23, 0.46, 0.56, 0.54),   # 13 front bumper lip
    ]

    # Slots: 0=paint, 1=glass, 2=accent(stripe), 3=carbon
    bm = bmesh.new()
    crease_layer = bm.edges.layers.float.new("crease_edge")
    rings = []
    for y, wl, wb, ws, wr, zf, zb, zs, zr in profiles:
        st = min(0.15, wr * 0.30)
        door_pinch = -0.065 if (-0.75 <= y <= 0.75) else 0.0
        pts = [
            (0.0, y, zf),                      # 0 underbody center
            (wl, y, zf + 0.02),                # 1 R rocker
            (wb + door_pinch, y, zb),          # 2 R sculpted door belt
            (ws + door_pinch * 0.45, y, zs),   # 3 R sharp shoulder crease
            (wr, y, zr),                       # 4 R roof edge
            (st, y, zr + 0.012),               # 5 R center stripe edge
            (-st, y, zr + 0.012),              # 6 L center stripe edge
            (-wr, y, zr),                      # 7 L roof edge
            (-ws - door_pinch * 0.45, y, zs),  # 8 L sharp shoulder crease
            (-wb - door_pinch, y, zb),         # 9 L sculpted door belt
            (-wl, y, zf + 0.02),               # 10 L rocker
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i + 1]
        for j in range(n):
            jn = (j + 1) % n
            face = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            if j in (0, 10):
                face.material_index = 3  # carbon underbody
            elif i in (7, 8) and j in (4, 5, 6):
                face.material_index = 1  # clean windshield glass (no stripe bleeding!)
            elif i == 4 and j in (4, 5, 6):
                face.material_index = 1  # clean fastback engine glass (opaque rear deck below i=3!)
            elif i in (5, 6) and j in (3, 7):
                face.material_index = 1  # flush side cockpit glass
            elif j == 5 and i in (9, 10, 11, 12):
                face.material_index = 2  # crisp hood-only racing stripe (zero floating roof patch!)
            else:
                face.material_index = 0

    bm.faces.new(rings[0][::-1]).material_index = 0
    bm.faces.new(rings[-1]).material_index = 0

    # Apply sharp automotive creases along beltline, shoulder, rockers, nose & rear decklid
    for i in range(len(rings)):
        for j in (1, 3, 4, 7, 8, 10):
            if i < len(rings) - 1:
                e = bm.edges.get((rings[i][j], rings[i + 1][j]))
                if e is not None:
                    e[crease_layer] = 0.88 if j in (1, 10, 4, 7) else 0.72
        if i in (0, 1, 9, 12, 13):
            for j in range(n):
                jn = (j + 1) % n
                e = bm.edges.get((rings[i][j], rings[i][jn]))
                if e is not None:
                    e[crease_layer] = 0.82 if i in (0, 13) else 0.58

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    body = _link("BodyShell", bm, None, root)
    body.data.materials.append(mats["paint"])
    body.data.materials.append(mats["glass"])
    body.data.materials.append(mats["accent"])
    body.data.materials.append(mats["carbon"])

    sub = body.modifiers.new("Subsurf", type="SUBSURF")
    sub.levels = 2
    sub.render_levels = 2
    return body


def _build_interior_and_engine(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    _box("CockpitTub", (1.28, 1.50, 0.14), (0.0, 0.05, 0.48), mats["interior"], root, bevel=0.02)
    _box("Dashboard", (1.24, 0.34, 0.24), (0.0, 0.62, 0.84), mats["interior"], root, bevel=0.025)
    _box("TelemetryScreen", (0.28, 0.03, 0.11), (0.0, 0.44, 0.90), mats["dash_glow"], root, rot=(math.radians(-16), 0, 0), bevel=0.005)
    _cyl("SteeringCol", 0.03, 0.03, 0.28, 12, (-0.32, 0.48, 0.86), (math.radians(72), 0, 0), mats["carbon"], root)
    _link("SteeringRim", _torus_bm(0.14, 0.02, 20, 8, axis="Y"), mats["carbon"], root).location = (-0.32, 0.38, 0.90)

    for sx in (-0.33, 0.33):
        _box(f"SeatBase_{sx}", (0.40, 0.44, 0.10), (sx, -0.02, 0.60), mats["interior"], root, bevel=0.02)
        _box(f"SeatBack_{sx}", (0.38, 0.10, 0.56), (sx, -0.22, 0.86), mats["interior"], root, rot=(math.radians(-18), 0, 0), bevel=0.025)
        _box(f"SeatHead_{sx}", (0.22, 0.08, 0.18), (sx, -0.32, 1.12), mats["seat_red"], root, rot=(math.radians(-14), 0, 0), bevel=0.02)

    for sx in (-0.54, 0.54):
        _cyl(f"CageMain_{sx}", 0.022, 0.022, 0.72, 10, (sx, -0.38, 0.96), (0, 0, 0), mats["cage"], root)
        _cyl(f"CageRear_{sx}", 0.020, 0.020, 0.82, 10, (sx * 0.92, -0.78, 0.92), (math.radians(52), 0, 0), mats["cage"], root)
    _cyl("CageCross", 0.022, 0.022, 1.08, 10, (0.0, -0.38, 1.28), (0, math.radians(90), 0), mats["cage"], root)

    _box("EngineBay", (1.06, 0.66, 0.16), (0.0, -1.06, 0.74), mats["interior"], root, bevel=0.015)
    for sx in (-0.22, 0.22):
        _box(f"ValveCover_{sx}", (0.18, 0.44, 0.10), (sx, -1.04, 0.86), mats["engine_red"], root, bevel=0.018)
    _box("IntakePlenum", (0.26, 0.40, 0.12), (0.0, -1.04, 0.89), mats["silver"], root, bevel=0.022)


def _torus_bm(major: float, minor: float, maj_seg: int, min_seg: int, axis: str = "X") -> bmesh.types.BMesh:
    bm = bmesh.new()
    rings = []
    for i in range(maj_seg):
        a = (i / maj_seg) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        sub = []
        for j in range(min_seg):
            b = (j / min_seg) * math.tau
            cb, sb = math.cos(b), math.sin(b)
            r = major + minor * cb
            if axis == "X":
                p = (minor * sb, r * ca, r * sa)
            else:
                p = (r * ca, minor * sb, r * sa)
            sub.append(bm.verts.new(p))
        rings.append(sub)
    for i in range(maj_seg):
        ni = (i + 1) % maj_seg
        for j in range(min_seg):
            nj = (j + 1) % min_seg
            bm.faces.new((rings[i][j], rings[ni][j], rings[ni][nj], rings[i][nj]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def _add_wheel_arch(name: str, sx: float, ay: float, mat: bpy.types.Material, parent: bpy.types.Object, is_rear: bool) -> bpy.types.Object:
    bm = bmesh.new()
    segs = 22
    r_in, r_out = 0.408, 0.486
    x_in = sx * (0.93 if is_rear else 0.90)
    x_out = sx * (1.09 if is_rear else 1.04)
    rings = []
    for k in range(segs + 1):
        ang = math.radians(18 + (k / segs) * 144)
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
    return _link(name, bm, mat, parent)


def _build_aero_and_details(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    # Wide sharp carbon front splitter + recessed honeycomb mouth + vertical aero uprights + red tow hook
    _box("FrontSplitter", (1.82, 0.38, 0.044), (0.0, 1.98, 0.22), mats["carbon"], root, bevel=0.010)
    _box("FrontGrille", (0.96, 0.08, 0.17), (0.0, 2.095, 0.365), mats["carbon"], root, bevel=0.008)
    for gx in (-0.42, 0.0, 0.42):
        _box(f"GrilleBar_{gx}", (0.025, 0.10, 0.17), (gx, 2.105, 0.365), mats["paint"], root, bevel=0.004)
    _box("TowHook", (0.06, 0.13, 0.024), (0.56, 2.17, 0.29), mats["caliper"], root, bevel=0.005)
    for sx in (-1, 1):
        _box(f"Canard_{sx}", (0.14, 0.28, 0.024), (sx * 0.87, 1.92, 0.36), mats["carbon"], root, rot=(math.radians(-16), sx * math.radians(12), sx * math.radians(-18)), bevel=0.005)
        # Flush-angled hood heat extractor vents (never sticking up like blobs!)
        _box(f"HoodVent_{sx}", (0.28, 0.32, 0.016), (sx * 0.38, 1.48, 0.822), mats["carbon"], root, rot=(math.radians(-15), 0, 0), bevel=0.004)
        # Sleek flush-tapered carbon side blade intake behind doors
        _box(f"SideIntake_{sx}", (0.075, 0.56, 0.26), (sx * 0.945, -0.68, 0.57), mats["carbon"], root, rot=(0, 0, sx * math.radians(-6)), bevel=0.012)
        for sz in (0.51, 0.61):
            _box(f"IntakeStrake_{sx}_{sz}", (0.09, 0.44, 0.015), (sx * 0.955, -0.68, sz), mats["paint"], root, bevel=0.003)
        # Side skirt with crisp white rally pinstripe
        _box(f"SideSkirt_{sx}", (0.16, 1.92, 0.085), (sx * 0.91, 0.02, 0.225), mats["carbon"], root, bevel=0.010)
        _box(f"SkirtLip_{sx}", (0.036, 1.86, 0.020), (sx * 0.98, 0.02, 0.205), mats["accent"], root, bevel=0.004)
        # Aero wing mirrors
        _box(f"MirrorArm_{sx}", (0.16, 0.048, 0.030), (sx * 0.92, 0.56, 0.915), mats["carbon"], root, bevel=0.006)
        _box(f"MirrorHousing_{sx}", (0.16, 0.12, 0.068), (sx * 1.03, 0.54, 0.95), mats["paint"], root, bevel=0.016)
        # Crimson WRC mudflaps
        _box(f"Mudflap_{sx}", (0.28, 0.026, 0.26), (sx * 0.92, -1.78, 0.24), mats["paint"], root, bevel=0.006)
        for ay, tag in ((1.38, "F"), (-1.34, "R")):
            _add_wheel_arch(f"Arch_{tag}_{sx}", sx, ay, mats["carbon"], root, is_rear=(tag == "R"))

    # Aggressive 5-strake rear diffuser + QUAD brushed titanium exhaust tips
    _box("RearDiffuser", (1.64, 0.30, 0.18), (0.0, -1.96, 0.295), mats["carbon"], root, bevel=0.012)
    for fx in (-0.60, -0.30, 0.0, 0.30, 0.60):
        _box(f"DiffFin_{fx}", (0.024, 0.26, 0.20), (fx, -2.07, 0.27), mats["carbon"], root, bevel=0.004)
    for ex in (-0.44, -0.24, 0.24, 0.44):
        _cyl(f"ExhaustOuter_{ex}", 0.052, 0.052, 0.24, 20, (ex, -2.08, 0.34), (math.radians(90), 0, 0), mats["silver"], root)
        _cyl(f"ExhaustInner_{ex}", 0.040, 0.040, 0.25, 16, (ex, -2.09, 0.34), (math.radians(90), 0, 0), mats["carbon"], root)

    # Swan-neck GT carbon rear wing with sculpted endplates
    for sx in (-1, 1):
        _box(f"WingStrut_{sx}", (0.040, 0.20, 0.36), (sx * 0.46, -1.89, 1.11), mats["carbon"], root, rot=(math.radians(-16), 0, 0), bevel=0.007)
        _box(f"WingEndplate_{sx}", (0.030, 0.40, 0.21), (sx * 0.92, -1.97, 1.28), mats["paint"], root, bevel=0.006)
    _box("WingBlade", (1.86, 0.30, 0.040), (0.0, -1.97, 1.28), mats["carbon"], root, rot=(math.radians(9), 0, 0), bevel=0.009)
    _box("WingGurney", (1.84, 0.034, 0.042), (0.0, -2.11, 1.31), mats["accent"], root, bevel=0.004)

    # Planted sleek rally roof lightbar (lower profile)
    for sx in (-1, 1):
        _box(f"RoofRail_{sx}", (0.038, 0.62, 0.032), (sx * 0.40, -0.10, 1.39), mats["carbon"], root, bevel=0.007)
        for ry in (0.18, -0.34):
            _box(f"RoofFoot_{sx}_{ry}", (0.044, 0.075, 0.10), (sx * 0.40, ry, 1.345), mats["carbon"], root, bevel=0.007)
    _box("RoofCrossF", (0.84, 0.050, 0.030), (0.0, 0.18, 1.405), mats["carbon"], root, bevel=0.007)
    _box("RoofCrossR", (0.84, 0.050, 0.030), (0.0, -0.34, 1.405), mats["carbon"], root, bevel=0.007)
    _box("LightbarHouse", (0.82, 0.085, 0.064), (0.0, 0.22, 1.44), mats["carbon"], root, bevel=0.009)
    _box("LightbarLED", (0.74, 0.028, 0.042), (0.0, 0.265, 1.44), mats["headlight"], root, bevel=0.004)

    # Flush angled twin-blade LED headlights, 4 amber WRC fog pods in recessed grille, full-width sculpted taillight blade
    for sx in (-1, 1):
        _box(f"HeadlightBezel_{sx}", (0.36, 0.09, 0.082), (sx * 0.56, 2.02, 0.52), mats["carbon"], root, rot=(math.radians(-8), 0, sx * math.radians(-20)), bevel=0.010)
        _box(f"HeadlightDRL_{sx}", (0.32, 0.042, 0.028), (sx * 0.57, 2.065, 0.545), mats["headlight"], root, rot=(math.radians(-8), 0, sx * math.radians(-20)), bevel=0.004)
        _box(f"HeadlightLow_{sx}", (0.25, 0.042, 0.024), (sx * 0.56, 2.065, 0.502), mats["headlight"], root, rot=(math.radians(-8), 0, sx * math.radians(-20)), bevel=0.004)
    for fx in (-0.30, -0.10, 0.10, 0.30):
        _cyl(f"FogPod_{fx}", 0.050, 0.050, 0.06, 18, (fx, 2.13, 0.37), (math.radians(90), 0, 0), mats["fog"], root)
    _box("TaillightBezel", (1.60, 0.085, 0.10), (0.0, -2.075, 0.72), mats["carbon"], root, bevel=0.010)
    _box("TaillightBlade", (1.52, 0.048, 0.056), (0.0, -2.115, 0.72), mats["taillight"], root, bevel=0.007)


def _build_wheel(name: str, loc, mats: dict[str, bpy.types.Material], root: bpy.types.Object, is_right: bool) -> bpy.types.Object:
    pivot = bpy.data.objects.new(name, None)
    pivot.location = loc
    bpy.context.collection.objects.link(pivot)
    pivot.parent = root

    radius = 0.37
    width = 0.29
    side = 1.0 if is_right else -1.0
    rot_y90 = (0.0, math.radians(90), 0.0)

    # Hollow annular tire body
    bm_t = bmesh.new()
    segs = 36
    hw, hwb = width * 0.5, width * 0.5 - 0.026
    prof = [(-hw, radius * 0.66), (-hw, radius - 0.02), (-hwb, radius), (hwb, radius), (hw, radius - 0.02), (hw, radius * 0.66)]
    rings = []
    for i in range(segs):
        a = (i / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        rings.append([bm_t.verts.new((px, pr * ca, pr * sa)) for px, pr in prof])
    for i in range(segs):
        ni = (i + 1) % segs
        for j in range(len(prof)):
            jn = (j + 1) % len(prof)
            bm_t.faces.new((rings[i][j], rings[ni][j], rings[ni][jn], rings[i][jn]))
    bmesh.ops.recalc_face_normals(bm_t, faces=bm_t.faces)
    _link(f"{name}_Tire", bm_t, mats["rubber"], pivot)

    # Deep inner alloy barrel (silver lip + dark recessed back)
    _cyl(f"{name}_Barrel", radius * 0.66, radius * 0.66, width * 0.38, 28, (-side * 0.078, 0, 0), rot_y90, mats["drum"], pivot)
    bm_lip = _torus_bm(radius * 0.665, 0.024, 32, 12, axis="X")
    lip = _link(f"{name}_Lip", bm_lip, mats["silver"], pivot)
    lip.location = (side * width * 0.44, 0, 0)

    # Perforated steel brake rotor + bright red 6-piston Brembo caliper
    _cyl(f"{name}_Rotor", radius * 0.51, radius * 0.51, 0.026, 28, (side * 0.020, 0, 0), rot_y90, mats["rotor"], pivot)
    # Dark radial drilled dot cues on rotor face
    for k in range(10):
        a = (k / 10) * math.tau
        _cyl(f"{name}_Drill_{k}", 0.011, 0.011, 0.032, 8, (side * 0.022, math.cos(a) * radius * 0.37, math.sin(a) * radius * 0.37), rot_y90, mats["carbon"], pivot)
    _box(f"{name}_Caliper", (0.056, 0.13, 0.21), (side * 0.068, -0.14, 0.05), mats["caliper"], pivot, rot=(math.radians(-18), 0, 0), bevel=0.014)

    # 5 Y-spoke (10 forged spoke arms) in satin rally gold
    for i in range(5):
        base_a = (i / 5) * math.tau
        for off in (-0.19, 0.19):
            a = base_a + off * 0.55
            sy = math.cos(a) * radius * 0.35
            sz = math.sin(a) * radius * 0.35
            _box(f"{name}_Spoke_{i}_{off}", (0.030, 0.030, radius * 0.62), (side * width * 0.43, sy, sz), mats["gold"], pivot, rot=(base_a + off + math.pi * 0.5, 0, 0), bevel=0.007)

    # Machined center-lock hex nut
    _cyl(f"{name}_Lock", 0.072, 0.060, 0.055, 6, (side * width * 0.46, 0, 0), rot_y90, mats["carbon"], pivot)
    return pivot


def build_northstar_gtr() -> bpy.types.Object:
    root = bpy.data.objects.new("Northstar_GTR_Rally", None)
    bpy.context.collection.objects.link(root)
    mats = _make_materials()
    _build_body_shell(mats, root)
    _build_interior_and_engine(mats, root)
    _build_aero_and_details(mats, root)
    _build_wheel("Wheel_FL", (-0.95, 1.38, 0.37), mats, root, is_right=False)
    _build_wheel("Wheel_FR", (0.95, 1.38, 0.37), mats, root, is_right=True)
    _build_wheel("Wheel_RL", (-0.98, -1.34, 0.37), mats, root, is_right=False)
    _build_wheel("Wheel_RR", (0.98, -1.34, 0.37), mats, root, is_right=True)
    return root


def _bake_contact_shadow(scene: bpy.types.Scene, output_path: str) -> None:
    """Render a soft top-down orthographic Cycles AO contact shadow PNG under the car."""
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=3.2)
    catcher = _link("ShadowCatcher", bm, _mat("ShadowMat", (1.0, 1.0, 1.0, 1.0), roughness=1.0), smooth=False)
    catcher.location = (0.0, 0.0, -0.005)
    catcher.is_shadow_catcher = True

    old_cam = scene.camera
    old_rx, old_ry = scene.render.resolution_x, scene.render.resolution_y
    old_trans = scene.render.film_transparent
    old_samples = scene.cycles.samples

    cam_data = bpy.data.cameras.new("ShadowCam")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = 6.2
    cam_obj = bpy.data.objects.new("ShadowCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_obj.location = (0.0, 0.0, 5.5)
    cam_obj.rotation_euler = (0.0, 0.0, 0.0)

    car_objs = [o for o in bpy.data.objects if o.type == "MESH" and o is not catcher]
    old_vis = {o: o.visible_camera for o in car_objs}
    for o in car_objs:
        o.visible_camera = False

    scene.camera = cam_obj
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.film_transparent = True
    scene.cycles.samples = 24
    scene.render.filepath = output_path
    bpy.ops.render.render(write_still=True)

    # Restore settings and clean up temporary shadow catcher
    for o, v in old_vis.items():
        o.visible_camera = v
    scene.camera = old_cam
    scene.render.resolution_x = old_rx
    scene.render.resolution_y = old_ry
    scene.render.film_transparent = old_trans
    scene.cycles.samples = old_samples
    bpy.data.objects.remove(catcher, do_unlink=True)
    bpy.data.objects.remove(cam_obj, do_unlink=True)


def _export_glb(filepath: str, root: bpy.types.Object) -> None:
    bpy.ops.object.select_all(action="DESELECT")

    def sel(obj):
        obj.select_set(True)
        for ch in obj.children:
            sel(ch)

    sel(root)
    bpy.ops.export_scene.gltf(filepath=filepath, export_format="GLB", use_selection=True, export_apply=True, export_yup=True)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser()
    p.add_argument("--output-dir", default="outputs")
    p.add_argument("--mode", choices=["preview", "still", "turntable"], default="preview")
    p.add_argument("--samples", type=int, default=48)
    p.add_argument("--res-x", type=int, default=1280)
    p.add_argument("--res-y", type=int, default=720)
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
    root = build_northstar_gtr()

    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.output_dir, "northstar_gt_rally.blend"))
    if args.export_glb:
        _export_glb(os.path.join(args.output_dir, "northstar_gt_rally.glb"), root)

    setup_studio_world(scene, top_color=(0.06, 0.14, 0.28, 1.0), bottom_color=(0.30, 0.40, 0.54, 1.0), strength=1.25)
    target = (0.0, 0.0, 0.72)
    create_area_light("KeySun", (6.5, 5.2, 5.8), target, energy=680.0, color=(1.0, 0.96, 0.90), size=3.2)
    create_area_light("SkyFill", (-6.2, 3.0, 3.8), target, energy=280.0, color=(0.68, 0.84, 1.0), size=5.0)
    create_area_light("BackRim", (-2.2, -6.4, 3.2), target, energy=440.0, color=(0.76, 0.90, 1.0), size=3.4)
    pref = ("OPTIX", "CUDA", "CPU") if args.device.upper() == "AUTO" else (args.device.upper(), "CPU")
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=pref, fps=args.fps)

    # Bake soft contact ground shadow PNG before adding visible snow studio floor
    _bake_contact_shadow(scene, os.path.join(args.output_dir, "northstar_shadow.png"))

    bm_f = bmesh.new()
    bmesh.ops.create_grid(bm_f, x_segments=12, y_segments=12, size=20.0)
    _link("Stage_Floor", bm_f, _mat("StageFloor", (0.76, 0.83, 0.92, 1.0), roughness=0.45, coat=0.35), smooth=False)

    hero_cam = create_camera("HeroCamera", (4.5, 4.9, 1.62), target, lens=46.0)
    scene.camera = hero_cam

    if args.mode == "preview":
        for fname, loc, lens in [
            ("preview_front.png", (4.5, 4.9, 1.62), 46.0),
            ("preview_angle.png", (-4.6, -4.6, 1.72), 45.0),
            ("preview_top.png", (0.0, 1.2, 7.6), 38.0),
        ]:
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
        animate_turntable_camera(scene, hero_cam, target=target, radius=6.2, height=1.85, frames=args.frames)
        scene.render.filepath = os.path.join(frames_dir, "frame_")
        bpy.ops.render.render(animation=True)


if __name__ == "__main__":
    main()
