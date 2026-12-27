"""Clean-room HQ Blender 5.2 sculptural builder for the Pearl White & Exposed Carbon
Track Hypercar (inspired by open-tunnel F1-aero hypercar reference).

Architecture (separate aerodynamic sub-assemblies — kills the single-tube soap-bar look):
- Narrow teardrop exposed-carbon monocoque canopy with wraparound glass, wiper & roof snorkel
- Low-slung central nose & cockpit tub with deeply undercut side Venturi tunnels
- 4 independent high-arched sculpted wheel pods with front shark-gill louvers & rear haunches
- Open F1 multi-element carbon front splitter, twin nose pylons, endplates & shark-fin bargeboards
- Integrated curved Pearl White rear bridge wing spanning the sculpted rear haunches
- Teardrop dark projector headlights on the inner fender slope + slim wraparound ruby LED tail strip
- Satin gunmetal 5-split-Y (10-spoke) forged center-lock wheels, bronze lock nuts,
  perforated carbon-ceramic brake discs & monoblock calipers
- Cycles soft orthographic contact shadow bake (northstar_shadow.png)

Preserves exact Three.js wheel pivots: Wheel_FL, Wheel_FR, Wheel_RL, Wheel_RR.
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
    parse_script_args,
    reset_scene,
    setup_studio_world,
)


def _mat(
    name: str,
    base_color=(0.9, 0.9, 0.9, 1.0),
    metallic=0.0,
    roughness=0.5,
    coat=0.0,
    coat_roughness=0.02,
    alpha=1.0,
    emission_color=None,
    emission_strength=0.0,
    carbon_weave=False,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "Alpha" in bsdf.inputs and alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
    if emission_color is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = emission_color
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    if carbon_weave:
        # Subtle procedural twill carbon sheen (exported smoothly in glTF as dark glossy carbon)
        coord = nt.nodes.new("ShaderNodeTexCoord")
        checker = nt.nodes.new("ShaderNodeTexChecker")
        checker.inputs["Scale"].default_value = 90.0
        checker.inputs["Color1"].default_value = (0.022, 0.024, 0.029, 1.0)
        checker.inputs["Color2"].default_value = (0.052, 0.056, 0.066, 1.0)
        nt.links.new(coord.outputs["Object"], checker.inputs["Vector"])
        nt.links.new(checker.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def _link(name: str, bm: bmesh.types.BMesh, mat, parent=None, smooth=True, subsurf=0) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat is not None:
        if isinstance(mat, list):
            for m in mat:
                obj.data.materials.append(m)
        else:
            obj.data.materials.append(mat)
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    if subsurf > 0:
        mod = obj.modifiers.new("Subsurf", type="SUBSURF")
        mod.levels = subsurf
        mod.render_levels = subsurf
    if parent is not None:
        obj.parent = parent
    return obj


def _loft_rings(name: str, rings_pts: list[list[tuple[float, float, float]]], mat, parent, cap_ends=True, closed_ring=True, subsurf=2, mat_fn=None, creases=None) -> bpy.types.Object:
    bm = bmesh.new()
    clayer = bm.edges.layers.float.new("crease_edge") if creases else None
    v_rings = [[bm.verts.new(p) for p in r] for r in rings_pts]
    n = len(v_rings[0])
    for i in range(len(v_rings) - 1):
        r0, r1 = v_rings[i], v_rings[i + 1]
        j_count = n if closed_ring else n - 1
        for j in range(j_count):
            jn = (j + 1) % n
            f = bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
            if mat_fn is not None:
                f.material_index = mat_fn(i, j)
    if cap_ends and closed_ring:
        bm.faces.new(v_rings[0][::-1]).material_index = 0
        bm.faces.new(v_rings[-1]).material_index = 0
    if creases and clayer is not None:
        for i, j_list, val in creases:
            if i == "ALL_J":
                for ii in range(len(v_rings) - 1):
                    for j in j_list:
                        e = bm.edges.get((v_rings[ii][j], v_rings[ii + 1][j]))
                        if e is not None:
                            e[clayer] = val
            elif isinstance(i, int) and 0 <= i < len(v_rings):
                for j in j_list:
                    jn = (j + 1) % n
                    e = bm.edges.get((v_rings[i][j], v_rings[i][jn]))
                    if e is not None:
                        e[clayer] = val
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return _link(name, bm, mat, parent, smooth=True, subsurf=subsurf)


def _box(name: str, size, loc, mat, parent, rot=(0.0, 0.0, 0.0), bevel=0.008, smooth=True):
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
            p = (minor * sb, r * ca, r * sa) if axis == "X" else (r * ca, minor * sb, r * sa)
            sub.append(bm.verts.new(p))
        rings.append(sub)
    for i in range(maj_seg):
        ni = (i + 1) % maj_seg
        for j in range(min_seg):
            nj = (j + 1) % min_seg
            bm.faces.new((rings[i][j], rings[ni][j], rings[ni][nj], rings[i][nj]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def _make_materials() -> dict[str, bpy.types.Material]:
    return {
        "white": _mat("Mat_PearlWhite", (0.94, 0.955, 0.975, 1.0), metallic=0.14, roughness=0.11, coat=1.0, coat_roughness=0.015),
        "carbon": _mat("Mat_CarbonWeave", (0.032, 0.035, 0.042, 1.0), metallic=0.38, roughness=0.20, coat=0.95, coat_roughness=0.03, carbon_weave=True),
        "carbon_matte": _mat("Mat_CarbonMatte", (0.025, 0.027, 0.032, 1.0), metallic=0.20, roughness=0.46),
        "glass": _mat("Mat_CockpitGlass", (0.04, 0.06, 0.09, 1.0), metallic=0.22, roughness=0.03, coat=1.0, coat_roughness=0.01, alpha=0.46),
        "interior": _mat("Mat_Alcantara", (0.04, 0.042, 0.048, 1.0), metallic=0.0, roughness=0.88),
        "badge": _mat("Mat_SilverBadge", (0.78, 0.81, 0.86, 1.0), metallic=0.96, roughness=0.16),
        "dash_glow": _mat("Mat_DashTelemetry", (0.12, 0.78, 1.0, 1.0), roughness=0.1, emission_color=(0.20, 0.82, 1.0, 1.0), emission_strength=3.0),
        "rubber": _mat("Mat_TrackTire", (0.022, 0.024, 0.028, 1.0), metallic=0.0, roughness=0.78),
        "gunmetal": _mat("Mat_ForgedGunmetal", (0.28, 0.30, 0.34, 1.0), metallic=0.92, roughness=0.22),
        "bronze": _mat("Mat_CenterLockBronze", (0.68, 0.56, 0.36, 1.0), metallic=0.92, roughness=0.24),
        "rotor": _mat("Mat_CeramicRotor", (0.34, 0.36, 0.40, 1.0), metallic=0.75, roughness=0.38),
        "caliper": _mat("Mat_MonoCaliper", (0.48, 0.50, 0.54, 1.0), metallic=0.80, roughness=0.28),
        "headlight_body": _mat("Mat_HeadlightHousing", (0.03, 0.035, 0.045, 1.0), metallic=0.5, roughness=0.18),
        "headlight": _mat("Mat_HeadlightDRL", (0.97, 0.99, 1.0, 1.0), roughness=0.04, emission_color=(0.90, 0.96, 1.0, 1.0), emission_strength=7.5),
        "taillight": _mat("Mat_TaillightLED", (0.98, 0.05, 0.04, 1.0), roughness=0.06, emission_color=(1.0, 0.06, 0.04, 1.0), emission_strength=7.2),
        "exhaust": _mat("Mat_TitaniumExhaust", (0.66, 0.62, 0.58, 1.0), metallic=0.95, roughness=0.22),
    }


def _build_central_tub_and_nose(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    """Narrow sculpted white Formula-1-style nose & floating pinched side-pod body."""
    # (y, half_width_bot, half_width_mid, half_width_top, z_bot, z_mid, z_top)
    st = [
        (-2.12, 0.34, 0.48, 0.42, 0.32, 0.56, 0.80),   # 0 rear spine tail
        (-1.68, 0.38, 0.54, 0.48, 0.28, 0.62, 0.88),   # 1 rear engine deck
        (-1.12, 0.42, 0.58, 0.54, 0.24, 0.66, 0.96),   # 2 engine deck forward
        (-0.56, 0.50, 0.68, 0.56, 0.22, 0.68, 0.92),   # 3 floating side-body rear edge
        (0.08,  0.54, 0.72, 0.58, 0.22, 0.68, 0.86),   # 4 door flank peak (deeply undercut!)
        (0.68,  0.50, 0.66, 0.56, 0.23, 0.66, 0.80),   # 5 cowl waist
        (1.16,  0.46, 0.54, 0.48, 0.24, 0.58, 0.72),   # 6 deep hood dip
        (1.66,  0.42, 0.49, 0.40, 0.26, 0.52, 0.62),   # 7 narrow F1 nose mid
        (2.04,  0.34, 0.42, 0.30, 0.30, 0.46, 0.52),   # 8 nose tip arch above front wing
        (2.22,  0.22, 0.28, 0.19, 0.34, 0.41, 0.44),   # 9 sculpted nose prow
    ]
    rings = []
    for y, wb, wm, wt, zb, zm, zt in st:
        rings.append([
            (0.0, y, zb),
            (wb, y, zb + 0.04),
            (wm, y, zm),
            (wt, y, zt),
            (0.0, y, zt + 0.02),
            (-wt, y, zt),
            (-wm, y, zm),
            (-wb, y, zb + 0.04),
        ])
    creases = [("ALL_J", [1, 3, 5, 7], 0.55), (9, list(range(8)), 0.78), (0, list(range(8)), 0.75)]
    _loft_rings("CentralNoseTub", rings, mats["white"], root, subsurf=2, creases=creases)

    # Recessed carbon hood S-duct exit vent + nose emblem
    _box("HoodSDuctFrame", (0.38, 0.26, 0.036), (0.0, 1.04, 0.74), mats["carbon"], root, rot=(math.radians(-16), 0, 0), bevel=0.008)
    _box("HoodSDuctHole", (0.28, 0.18, 0.030), (0.0, 1.06, 0.73), mats["carbon_matte"], root, rot=(math.radians(-16), 0, 0), bevel=0.004)
    _box("NoseBadge", (0.075, 0.085, 0.012), (0.0, 1.88, 0.562), mats["badge"], root, rot=(math.radians(-20), 0, 0), bevel=0.003)

    # Lower exposed carbon monocoque floor & deep Venturi side-channels
    _box("CarbonFloor", (1.68, 3.04, 0.055), (0.0, -0.05, 0.155), mats["carbon"], root, bevel=0.012)
    for sx in (-1, 1):
        # Iconic sculpted floating white side blade spanning between front wheel & rear tunnel
        _box(f"SideFlankBlade_{sx}", (0.14, 1.18, 0.34), (sx * 0.66, 0.04, 0.52), mats["white"], root, rot=(0, sx * math.radians(-10), sx * math.radians(6)), bevel=0.032)
        # Massive carbon shark-fin bargeboard / side splitter sweeping out behind front wheel
        _box(f"Bargeboard_{sx}", (0.22, 0.62, 0.34), (sx * 0.86, 0.78, 0.32), mats["carbon"], root, rot=(math.radians(28), 0, sx * math.radians(-18)), bevel=0.012)
        # Lower curved carbon Venturi skirt lip
        _box(f"SideSkirt_{sx}", (0.26, 1.56, 0.065), (sx * 0.82, -0.08, 0.18), mats["carbon"], root, bevel=0.012)
        _box(f"TunnelHollow_{sx}", (0.38, 1.38, 0.42), (sx * 0.68, -0.26, 0.38), mats["carbon_matte"], root, bevel=0.018)
        # Side intake winglet fin behind front wheel
        _box(f"SideWinglet_{sx}", (0.20, 0.18, 0.022), (sx * 0.90, 0.64, 0.56), mats["carbon"], root, rot=(math.radians(-6), 0, sx * math.radians(-12)), bevel=0.005)


def _build_fender_pod(name: str, sx: float, yc: float, width: float, length: float, z_peak: float, is_rear: bool, mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    """Sculpted high-arched aerodynamic wheel pod arching gracefully ABOVE the central nose/deck."""
    stations = [
        (-0.56, 0.44, 0.24, 0.46),
        (-0.34, 0.86, 0.22, 0.84),
        (0.00,  1.00, 0.24, 1.00),
        (0.32,  0.90, 0.22, 0.92),
        (0.56,  0.54, 0.24, 0.58),
    ]
    x_center = sx * (0.81 if is_rear else 0.78)
    if is_rear:
        # Rear haunches swell wider and flow smoothly back into the tail bridge
        x_center = sx * 0.83
    rings = []
    for yt, w_sc, z_low, z_sc in stations:
        y = yc + yt * length
        hw = width * 0.5 * w_sc
        zt = z_low + (z_peak - z_low) * z_sc
        xm = x_center + sx * hw * 0.22
        if is_rear and yt < -0.2:
            zt += 0.04  # muscular upturned tail haunch
        rings.append([
            (x_center - sx * hw * 0.65, y, z_low + 0.08),
            (x_center + sx * hw * 0.88, y, z_low + 0.06),
            (x_center + sx * hw * 1.02, y, z_low + (zt - z_low) * 0.52),
            (xm + sx * hw * 0.52, y, zt),
            (x_center - sx * hw * 0.35, y, zt + 0.02),
            (x_center - sx * hw * 0.82, y, z_low + (zt - z_low) * 0.56),
        ])
    creases = [("ALL_J", [2, 3, 4], 0.42)]
    _loft_rings(name, rings, mats["white"], root, subsurf=2, creases=creases)

    # Dark inner wheel well liner so hollow arches look deep and photoreal
    _cyl(f"{name}_Well", 0.39, 0.39, 0.30, 22, (sx * (0.70 if is_rear else 0.67), yc, 0.35), (0.0, math.radians(90), 0.0), mats["carbon_matte"], root)

    if not is_rear:
        # 4 sculpted shark-gill louvers on crown of front fender
        for k in range(4):
            ly = yc + 0.20 - k * 0.11
            _box(f"{name}_Louver_{k}", (0.19, 0.026, 0.028), (sx * 0.78, ly, z_peak - 0.01 - k * 0.008), mats["carbon_matte"], root, rot=(math.radians(18), 0, sx * math.radians(-10)), bevel=0.004)
        # Signature front-fender carbon wing arch vent behind front tire
        _box(f"{name}_ExitVent", (0.18, 0.26, 0.22), (sx * 0.74, yc - 0.44, 0.68), mats["carbon_matte"], root, rot=(math.radians(-22), 0, sx * math.radians(14)), bevel=0.008)
        # Teardrop multi-projector headlight nestled flush on inner-front fender slope
        hl_loc = (sx * 0.69, yc + 0.44, 0.66)
        _box(f"{name}_HLHousing", (0.18, 0.34, 0.088), hl_loc, mats["headlight_body"], root, rot=(math.radians(-26), sx * math.radians(16), sx * math.radians(-14)), bevel=0.028)
        for py, pr in ((0.06, 0.032), (-0.04, 0.026)):
            _cyl(f"{name}_Proj_{py}", pr, pr, 0.04, 14, (hl_loc[0] - sx * 0.01, hl_loc[1] + py, hl_loc[2] + 0.018), (math.radians(66), 0, sx * math.radians(-14)), mats["headlight"], root)
        # Sleek white teardrop stalk mirror perched on outer fender shoulder
        _box(f"{name}_MirrorStalk", (0.12, 0.040, 0.075), (sx * 0.90, yc - 0.56, 0.80), mats["carbon"], root, rot=(0, sx * math.radians(-22), 0), bevel=0.008)
        _box(f"{name}_MirrorCap", (0.17, 0.11, 0.065), (sx * 0.97, yc - 0.56, 0.865), mats["white"], root, bevel=0.022)


def _build_carbon_canopy(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    """Narrow jet-fighter teardrop exposed-carbon canopy & wraparound tinted glass bubble."""
    # (y, hw_base, hw_roof, z_base, z_top)
    st = [
        (-1.26, 0.24, 0.14, 0.88, 1.00),   # 0 dorsal tail spine
        (-0.82, 0.44, 0.26, 0.86, 1.15),   # 1 rear canopy taper
        (-0.32, 0.56, 0.36, 0.80, 1.19),   # 2 cabin roof peak
        (0.18,  0.58, 0.38, 0.78, 1.16),   # 3 windshield header
        (0.62,  0.54, 0.38, 0.76, 0.95),   # 4 curved glass mid
        (0.92,  0.48, 0.34, 0.74, 0.78),   # 5 windshield base cowl
    ]
    rings = []
    for y, hwb, hwr, zb, zt in st:
        rings.append([
            (0.0, y, zb),
            (hwb, y, zb + 0.03),
            (hwb * 0.92, y, zb + (zt - zb) * 0.52),
            (hwr, y, zt),
            (0.0, y, zt + 0.025),
            (-hwr, y, zt),
            (-hwb * 0.92, y, zb + (zt - zb) * 0.52),
            (-hwb, y, zb + 0.03),
        ])

    def canopy_mat(i, j):
        # Slot 0 = carbon roof/halo, Slot 1 = crystal wraparound glass
        if i in (3, 4) and j in (2, 3, 4, 5):
            return 1  # wraparound fighter-jet windshield
        if i in (1, 2) and j in (1, 2, 5, 6):
            return 1  # curved teardrop side glass
        return 0

    _loft_rings("CarbonCanopy", rings, [mats["carbon"], mats["glass"]], root, subsurf=2, mat_fn=canopy_mat, creases=[("ALL_J", [1, 7], 0.65)])

    # Signature overhead carbon roof snorkel air scoop feeding V12 engine bay
    _box("RoofSnorkel", (0.24, 0.44, 0.14), (0.0, -0.44, 1.215), mats["carbon"], root, rot=(math.radians(-6), 0, 0), bevel=0.032)
    _box("SnorkelHole", (0.16, 0.10, 0.085), (0.0, -0.24, 1.22), mats["carbon_matte"], root, bevel=0.012)

    # Center-mounted endurance windshield wiper blade sweeping up the curved glass
    _box("AeroWiper", (0.022, 0.52, 0.016), (0.08, 0.68, 0.96), mats["carbon_matte"], root, rot=(math.radians(32), 0, math.radians(-18)), bevel=0.004)


def _build_interior(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    _box("CockpitTub", (0.94, 1.26, 0.12), (0.0, 0.0, 0.44), mats["interior"], root, bevel=0.02)
    _box("Dashboard", (0.92, 0.28, 0.22), (0.0, 0.46, 0.72), mats["interior"], root, bevel=0.025)
    _box("TelemetryBar", (0.28, 0.03, 0.075), (0.0, 0.34, 0.78), mats["dash_glow"], root, rot=(math.radians(-18), 0, 0), bevel=0.004)
    _cyl("SteeringCol", 0.026, 0.026, 0.24, 10, (-0.24, 0.36, 0.73), (math.radians(74), 0, 0), mats["carbon"], root)
    _box("SteeringYoke", (0.24, 0.035, 0.11), (-0.24, 0.25, 0.77), mats["carbon"], root, bevel=0.010)
    for sx in (-0.24, 0.24):
        _box(f"SeatShell_{sx}", (0.34, 0.10, 0.46), (sx, -0.24, 0.72), mats["carbon"], root, rot=(math.radians(-24), 0, 0), bevel=0.020)
        _box(f"SeatPad_{sx}", (0.28, 0.38, 0.08), (sx, -0.02, 0.54), mats["interior"], root, bevel=0.015)


def _build_f1_aero_wings(mats: dict[str, bpy.types.Material], root: bpy.types.Object) -> None:
    """Open multi-element F1 carbon front wing & curved integrated Pearl White rear bridge wing."""
    # Swept exposed carbon front splitter / F1 wing
    _box("FrontWingMain", (1.96, 0.46, 0.038), (0.0, 2.08, 0.165), mats["carbon"], root, bevel=0.010)
    _box("FrontWingFlap", (1.88, 0.24, 0.028), (0.0, 2.16, 0.245), mats["carbon"], root, rot=(math.radians(14), 0, 0), bevel=0.008)
    # Twin sculpted nose pylons forming the iconic open front Venturi mouth
    for sx in (-1, 1):
        _box(f"NosePylon_{sx}", (0.055, 0.38, 0.28), (sx * 0.18, 2.00, 0.30), mats["carbon"], root, rot=(math.radians(-16), 0, 0), bevel=0.009)
        _box(f"FrontEndplate_{sx}", (0.042, 0.48, 0.22), (sx * 0.96, 2.06, 0.24), mats["carbon"], root, rot=(0, sx * math.radians(12), sx * math.radians(-8)), bevel=0.009)
        _box(f"FrontFlick_{sx}", (0.14, 0.22, 0.022), (sx * 0.88, 2.08, 0.32), mats["carbon"], root, rot=(math.radians(-22), sx * math.radians(16), sx * math.radians(-16)), bevel=0.005)
    # Dark interior radiator mouth shadow far inside
    _box("NoseMouthDark", (0.76, 0.16, 0.22), (0.0, 1.84, 0.30), mats["carbon_matte"], root, bevel=0.010)

    # Massive curved integrated Pearl White rear bridge wing arching over haunches
    bm_w = bmesh.new()
    segs = 16
    w_rings = []
    for k in range(segs + 1):
        u = (k / segs) * 2.0 - 1.0  # -1..+1
        x = u * 0.94
        arch_z = 1.04 - (u ** 2) * 0.15  # graceful curved halo arch dropping into rear fenders
        sweep_y = -1.96 + (u ** 2) * 0.18
        w_rings.append([
            bm_w.verts.new((x, sweep_y + 0.18, arch_z)),
            bm_w.verts.new((x, sweep_y - 0.18, arch_z + 0.035)),
            bm_w.verts.new((x, sweep_y - 0.18, arch_z - 0.010)),
            bm_w.verts.new((x, sweep_y + 0.18, arch_z - 0.032)),
        ])
    for k in range(segs):
        a, b = w_rings[k], w_rings[k + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm_w.faces.new((a[j], a[jn], b[jn], b[j]))
    bm_w.faces.new(w_rings[0][::-1])
    bm_w.faces.new(w_rings[-1])
    bmesh.ops.recalc_face_normals(bm_w, faces=bm_w.faces)
    _link("RearBridgeWing", bm_w, mats["white"], root, smooth=True, subsurf=1)

    # Twin thin carbon swan-neck rear deck stays + aggressive rear Venturi diffuser
    for sx in (-1, 1):
        _box(f"RearStay_{sx}", (0.035, 0.22, 0.24), (sx * 0.34, -1.86, 0.90), mats["carbon"], root, bevel=0.006)
    _box("RearDiffuser", (1.62, 0.44, 0.28), (0.0, -1.92, 0.30), mats["carbon"], root, rot=(math.radians(16), 0, 0), bevel=0.015)
    for fx in (-0.64, -0.32, 0.0, 0.32, 0.64):
        _box(f"RearFin_{fx}", (0.024, 0.38, 0.28), (fx, -2.02, 0.29), mats["carbon"], root, bevel=0.004)

    # Top-center titanium hypercar exhausts + ultra-slim full-width ruby LED taillight blade
    for ex in (-0.11, 0.11):
        _cyl(f"TopExhaust_{ex}", 0.056, 0.056, 0.22, 20, (ex, -1.96, 0.68), (math.radians(82), 0, 0), mats["exhaust"], root)
        _cyl(f"TopExInner_{ex}", 0.044, 0.044, 0.24, 16, (ex, -1.98, 0.68), (math.radians(82), 0, 0), mats["carbon_matte"], root)
    _box("TaillightBezel", (1.66, 0.08, 0.064), (0.0, -2.09, 0.72), mats["carbon_matte"], root, bevel=0.008)
    _box("TaillightBlade", (1.58, 0.04, 0.030), (0.0, -2.125, 0.72), mats["taillight"], root, bevel=0.005)


def _build_wheel(name: str, loc, radius: float, width: float, mats: dict[str, bpy.types.Material], root: bpy.types.Object, is_right: bool) -> bpy.types.Object:
    pivot = bpy.data.objects.new(name, None)
    pivot.location = loc
    bpy.context.collection.objects.link(pivot)
    pivot.parent = root
    side = 1.0 if is_right else -1.0
    rot_y90 = (0.0, math.radians(90), 0.0)

    # Sleek low-profile Michelin-style track tire (hollow annular profile)
    bm_t = bmesh.new()
    segs = 38
    hw, hwb = width * 0.5, width * 0.5 - 0.022
    prof = [(-hw, radius * 0.72), (-hw, radius - 0.018), (-hwb, radius), (hwb, radius), (hw, radius - 0.018), (hw, radius * 0.72)]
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

    # Gunmetal forged rim barrel & lip
    _cyl(f"{name}_Barrel", radius * 0.71, radius * 0.71, width * 0.40, 28, (-side * 0.075, 0, 0), rot_y90, mats["carbon_matte"], pivot)
    lip = _link(f"{name}_Lip", _torus_bm(radius * 0.72, 0.019, 36, 10, axis="X"), mats["gunmetal"], pivot)
    lip.location = (side * width * 0.44, 0, 0)

    # Huge perforated carbon-ceramic brake disc + subtle silver/gunmetal monoblock caliper
    _cyl(f"{name}_Rotor", radius * 0.56, radius * 0.56, 0.026, 30, (side * 0.024, 0, 0), rot_y90, mats["rotor"], pivot)
    _box(f"{name}_Caliper", (0.056, 0.13, 0.22), (side * 0.070, -0.15, 0.05), mats["caliper"], pivot, rot=(math.radians(-18), 0, 0), bevel=0.014)

    # Forged satin gunmetal 5-split-Y (10 razor-thin spoke arms)
    for i in range(5):
        base_a = (i / 5) * math.tau
        for off in (-0.21, 0.21):
            a = base_a + off * 0.52
            sy = math.cos(a) * radius * 0.38
            sz = math.sin(a) * radius * 0.38
            _box(f"{name}_Spoke_{i}_{off}", (0.024, 0.020, radius * 0.66), (side * width * 0.43, sy, sz), mats["gunmetal"], pivot, rot=(base_a + off + math.pi * 0.5, 0, 0), bevel=0.005)

    # Center-lock nut with signature bronze anodized ring
    _cyl(f"{name}_LockRing", 0.076, 0.072, 0.036, 20, (side * width * 0.44, 0, 0), rot_y90, mats["bronze"], pivot)
    _cyl(f"{name}_LockCap", 0.054, 0.048, 0.054, 6, (side * width * 0.46, 0, 0), rot_y90, mats["carbon_matte"], pivot)
    return pivot


def build_valkyrie_hypercar() -> bpy.types.Object:
    root = bpy.data.objects.new("Northstar_GTR_Rally", None)
    bpy.context.collection.objects.link(root)
    mats = _make_materials()
    _build_central_tub_and_nose(mats, root)
    for sx, tag in ((-1.0, "L"), (1.0, "R")):
        _build_fender_pod(f"Fender_F_{tag}", sx, 1.38, 0.46, 1.24, 0.87, is_rear=False, mats=mats, root=root)
        _build_fender_pod(f"Fender_R_{tag}", sx, -1.36, 0.56, 1.56, 0.96, is_rear=True, mats=mats, root=root)
    _build_carbon_canopy(mats, root)
    _build_interior(mats, root)
    _build_f1_aero_wings(mats, root)
    _build_wheel("Wheel_FL", (-0.86, 1.38, 0.35), 0.35, 0.27, mats, root, is_right=False)
    _build_wheel("Wheel_FR", (0.86, 1.38, 0.35), 0.35, 0.27, mats, root, is_right=True)
    _build_wheel("Wheel_RL", (-0.90, -1.36, 0.38), 0.38, 0.32, mats, root, is_right=False)
    _build_wheel("Wheel_RR", (0.90, -1.36, 0.38), 0.38, 0.32, mats, root, is_right=True)
    return root


def _bake_contact_shadow(scene: bpy.types.Scene, output_path: str) -> None:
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
    p.add_argument("--res-x", type=int, default=960)
    p.add_argument("--res-y", type=int, default=540)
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
    root = build_valkyrie_hypercar()

    if args.save_blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.output_dir, "northstar_gt_rally.blend"))
    if args.export_glb:
        _export_glb(os.path.join(args.output_dir, "northstar_gt_rally.glb"), root)

    # Clean bright gallery showroom studio matching the crisp Pearl White reference image
    setup_studio_world(scene, top_color=(0.76, 0.80, 0.86, 1.0), bottom_color=(0.88, 0.90, 0.94, 1.0), strength=1.15)
    target = (0.0, 0.05, 0.56)
    create_area_light("KeyTop", (4.5, 5.2, 5.4), target, energy=520.0, color=(1.0, 0.99, 0.96), size=4.0)
    create_area_light("SideStrip", (-5.5, 1.5, 3.2), target, energy=260.0, color=(0.90, 0.95, 1.0), size=6.0)
    create_area_light("RearRim", (3.2, -5.8, 3.6), target, energy=360.0, color=(0.92, 0.96, 1.0), size=4.2)
    pref = ("OPTIX", "CUDA", "CPU") if args.device.upper() == "AUTO" else (args.device.upper(), "CPU")
    configure_cycles(scene, samples=args.samples, res_x=args.res_x, res_y=args.res_y, device_preference=pref, fps=args.fps)

    _bake_contact_shadow(scene, os.path.join(args.output_dir, "northstar_shadow.png"))

    bm_f = bmesh.new()
    bmesh.ops.create_grid(bm_f, x_segments=8, y_segments=8, size=24.0)
    _link("Stage_Floor", bm_f, _mat("StageFloor", (0.88, 0.90, 0.93, 1.0), roughness=0.22, coat=0.55), smooth=False)

    hero_cam = create_camera("HeroCamera", (4.3, 4.7, 1.25), target, lens=50.0)
    scene.camera = hero_cam

    if args.mode == "preview":
        for fname, loc, lens in [
            ("preview_front.png", (4.3, 4.7, 1.25), 50.0),   # exact 3/4 reference framing
            ("preview_angle.png", (-4.4, -4.5, 1.38), 46.0), # dramatic rear 3/4
            ("preview_top.png", (0.0, 0.6, 7.6), 40.0),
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
        animate_turntable_camera(scene, hero_cam, target=target, radius=6.0, height=1.55, frames=args.frames)
        scene.render.filepath = os.path.join(frames_dir, "frame_")
        bpy.ops.render.render(animation=True)


if __name__ == "__main__":
    main()
