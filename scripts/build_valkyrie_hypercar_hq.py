"""Clean-room HQ Blender 5.2 sculptural builder for the Pearl White & Exposed Carbon
Track Hypercar — v2 (fixed open wheel arches, recessed dark inner wells, flush teardrop
headlights, zero z-fighting, sleek side venturi carving, and exposed 10-spoke gunmetal wheels).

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
        coord = nt.nodes.new("ShaderNodeTexCoord")
        checker = nt.nodes.new("ShaderNodeTexChecker")
        checker.inputs["Scale"].default_value = 180.0
        checker.inputs["Color1"].default_value = (0.016, 0.018, 0.022, 1.0)
        checker.inputs["Color2"].default_value = (0.038, 0.042, 0.050, 1.0)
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


def _loft_rings(name: str, rings_pts, mat, parent, cap_ends=True, closed_ring=True, subsurf=2, mat_fn=None, creases=None):
    bm = bmesh.new()
    clayer = bm.edges.layers.float.new("crease_edge") if creases else None
    v_rings = [[bm.verts.new(p) for p in r] for r in rings_pts]
    n = len(v_rings[0])
    for i in range(len(v_rings) - 1):
        r0, r1 = v_rings[i], v_rings[i + 1]
        for j in range(n if closed_ring else n - 1):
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
        "carbon": _mat("Mat_CarbonWeave", (0.028, 0.032, 0.038, 1.0), metallic=0.40, roughness=0.20, coat=0.95, coat_roughness=0.03, carbon_weave=True),
        "carbon_matte": _mat("Mat_CarbonMatte", (0.020, 0.022, 0.026, 1.0), metallic=0.18, roughness=0.52),
        "glass": _mat("Mat_CockpitGlass", (0.04, 0.06, 0.09, 1.0), metallic=0.24, roughness=0.03, coat=1.0, coat_roughness=0.01, alpha=0.48),
        "interior": _mat("Mat_Alcantara", (0.04, 0.042, 0.048, 1.0), metallic=0.0, roughness=0.88),
        "badge": _mat("Mat_SilverBadge", (0.78, 0.81, 0.86, 1.0), metallic=0.96, roughness=0.16),
        "dash_glow": _mat("Mat_DashTelemetry", (0.12, 0.78, 1.0, 1.0), roughness=0.1, emission_color=(0.20, 0.82, 1.0, 1.0), emission_strength=3.0),
        "rubber": _mat("Mat_TrackTire", (0.022, 0.024, 0.028, 1.0), metallic=0.0, roughness=0.76),
        "gunmetal": _mat("Mat_ForgedGunmetal", (0.28, 0.30, 0.34, 1.0), metallic=0.92, roughness=0.20),
        "bronze": _mat("Mat_CenterLockBronze", (0.70, 0.56, 0.34, 1.0), metallic=0.92, roughness=0.22),
        "rotor": _mat("Mat_CeramicRotor", (0.34, 0.36, 0.40, 1.0), metallic=0.72, roughness=0.38),
        "caliper": _mat("Mat_MonoCaliper", (0.50, 0.52, 0.56, 1.0), metallic=0.82, roughness=0.26),
        "headlight_body": _mat("Mat_HeadlightHousing", (0.025, 0.030, 0.040, 1.0), metallic=0.45, roughness=0.16),
        "headlight": _mat("Mat_HeadlightDRL", (0.97, 0.99, 1.0, 1.0), roughness=0.04, emission_color=(0.90, 0.96, 1.0, 1.0), emission_strength=7.5),
        "taillight": _mat("Mat_TaillightLED", (0.98, 0.05, 0.04, 1.0), roughness=0.06, emission_color=(1.0, 0.06, 0.04, 1.0), emission_strength=7.5),
        "exhaust": _mat("Mat_TitaniumExhaust", (0.68, 0.64, 0.58, 1.0), metallic=0.95, roughness=0.20),
        "chain": _mat("Mat_SnowChainSteel", (0.78, 0.82, 0.88, 1.0), metallic=0.94, roughness=0.22),
    }


def _build_central_tub_and_nose(mats, root) -> None:
    # Sleek tapered F1 nose cone flowing into wide muscular cockpit sill & sculpted rear deck
    st = [
        (-2.10, 0.34, 0.46, 0.40, 0.34, 0.56, 0.78),
        (-1.66, 0.40, 0.56, 0.50, 0.28, 0.62, 0.88),
        (-1.12, 0.42, 0.62, 0.56, 0.24, 0.68, 0.95),
        (-0.56, 0.48, 0.72, 0.58, 0.22, 0.70, 0.91),
        (0.08,  0.50, 0.74, 0.60, 0.22, 0.70, 0.85),
        (0.68,  0.48, 0.66, 0.56, 0.23, 0.66, 0.78),
        (1.16,  0.44, 0.52, 0.46, 0.24, 0.56, 0.70),
        (1.66,  0.38, 0.46, 0.38, 0.26, 0.50, 0.61),
        (2.04,  0.30, 0.38, 0.28, 0.30, 0.45, 0.52),
        (2.20,  0.20, 0.26, 0.18, 0.34, 0.41, 0.44),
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
    _loft_rings("CentralNoseTub", rings, mats["white"], root, subsurf=2, creases=[("ALL_J", [1, 3, 5, 7], 0.58), (9, list(range(8)), 0.78), (0, list(range(8)), 0.75)])

    # Clean S-duct hood vent — dark cavity raised slightly forward with non-overlapping carbon rim
    _box("HoodSDuctHole", (0.30, 0.22, 0.032), (0.0, 1.07, 0.742), mats["carbon_matte"], root, rot=(math.radians(-16), 0, 0), bevel=0.006)
    _box("HoodSDuctLip", (0.38, 0.045, 0.026), (0.0, 0.96, 0.778), mats["carbon"], root, rot=(math.radians(-16), 0, 0), bevel=0.006)
    _box("NoseBadge", (0.072, 0.082, 0.012), (0.0, 1.88, 0.562), mats["badge"], root, rot=(math.radians(-20), 0, 0), bevel=0.003)

    # Exposed carbon floor + deeply undercut dark Venturi side channels
    _box("CarbonFloor", (1.64, 2.98, 0.052), (0.0, -0.05, 0.145), mats["carbon"], root, bevel=0.012)
    for sx in (-1, 1):
        # Sweeping sculpted white door/side blade floating cleanly above the dark Venturi channel
        _box(f"SideFlankUpper_{sx}", (0.14, 1.24, 0.24), (sx * 0.68, -0.02, 0.66), mats["white"], root, rot=(math.radians(4), sx * math.radians(-14), sx * math.radians(5)), bevel=0.036)
        # Sleek recessed inner Venturi shadow cavity tucked well inward
        _box(f"TunnelCore_{sx}", (0.26, 1.26, 0.32), (sx * 0.50, -0.18, 0.33), mats["carbon_matte"], root, bevel=0.018)
        # Lower sculpted carbon side skirt lip sweeping into rear diffuser
        _box(f"SideSkirt_{sx}", (0.24, 1.56, 0.055), (sx * 0.80, -0.06, 0.172), mats["carbon"], root, bevel=0.010)
        # Thin angled carbon aero bargeboard sweeping out behind front wheel
        _box(f"Bargeboard_{sx}", (0.042, 0.52, 0.28), (sx * 0.82, 0.72, 0.29), mats["carbon"], root, rot=(math.radians(26), sx * math.radians(16), sx * math.radians(-20)), bevel=0.008)
        _box(f"SideWinglet_{sx}", (0.18, 0.14, 0.020), (sx * 0.90, 0.62, 0.54), mats["carbon"], root, rot=(math.radians(-6), 0, sx * math.radians(-14)), bevel=0.004)


def _build_fender_arch_pod(name: str, sx: float, yc: float, wheel_r: float, x_abs: float, length: float, width: float, z_peak: float, is_rear: bool, mats, root) -> None:
    """Open-faced high-arched sculptural wheel arch shell mirrored strictly via sx * x_abs."""
    x_center = sx * abs(x_abs)
    bm = bmesh.new()
    segs = 20
    r_inner = wheel_r + 0.045
    r_outer = wheel_r + (0.145 if is_rear else 0.125)
    z_hub = wheel_r
    x_in = x_center - sx * (width * 0.66)
    x_out = x_center + sx * (width * 0.44)

    rings = []
    for k in range(segs + 1):
        t = k / segs
        ang = math.radians(-6 + t * 192)
        ca, sa = math.cos(ang), math.sin(ang)
        y_in = yc + ca * r_inner
        z_in = max(0.24, z_hub + sa * r_inner)
        y_out = yc + ca * (r_outer * (1.14 if is_rear else 1.12))
        z_out = max(0.27, z_hub + sa * r_outer + (0.040 if sa > 0.2 else 0.0))
        x_lip = x_out + sx * (0.024 if abs(ca) < 0.55 else 0.0)
        x_crown = (x_in + x_out) * 0.5 - sx * 0.03
        rings.append([
            bm.verts.new((x_in, y_in, z_in)),
            bm.verts.new((x_in, y_out, z_out)),
            bm.verts.new((x_crown, y_out, min(z_peak, z_out + 0.050))),
            bm.verts.new((x_lip, y_in + ca * 0.035, z_in + sa * 0.025)),
        ])

    for k in range(segs):
        a, b = rings[k], rings[k + 1]
        for j in range(4):
            jn = (j + 1) % 4
            bm.faces.new((a[j], a[jn], b[jn], b[j]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    _link(name, bm, mats["white"], root, smooth=True, subsurf=2)

    # Low tucked inner shoulder connecting the arch pod smoothly into the central body (never poking above arch!)
    blend_x = sx * (abs(x_abs) - width * 0.72)
    _box(f"{name}_Bridge", (width * 0.68, length * 0.72, 0.16), (blend_x, yc, z_peak - 0.22), mats["white"], root, bevel=0.042)

    if not is_rear:
        # 4 sculpted shark-gill louvers on crown of front fender
        for k in range(4):
            ly = yc + 0.18 - k * 0.105
            _box(f"{name}_Louver_{k}", (0.17, 0.022, 0.020), (x_center - sx * 0.05, ly, z_peak - 0.030), mats["carbon_matte"], root, rot=(math.radians(12), 0, sx * math.radians(-8)), bevel=0.004)
        # Sleek teardrop projector headlight nested flush on inner-front fender slope
        hl_loc = (x_center - sx * 0.10, yc + wheel_r + 0.02, 0.68)
        _box(f"{name}_HLHousing", (0.15, 0.28, 0.064), hl_loc, mats["headlight_body"], root, rot=(math.radians(-38), sx * math.radians(12), sx * math.radians(-12)), bevel=0.024)
        for py, pr in ((0.055, 0.024), (-0.045, 0.020)):
            _cyl(f"{name}_Proj_{py}", pr, pr, 0.034, 14, (hl_loc[0] - sx * 0.004, hl_loc[1] + py, hl_loc[2] + 0.015), (math.radians(52), 0, sx * math.radians(-12)), mats["headlight"], root)
        # White teardrop stalk mirror perched on rear shoulder of front fender
        _box(f"{name}_MirrorStalk", (0.11, 0.036, 0.068), (x_center + sx * 0.10, yc - 0.56, 0.77), mats["carbon"], root, rot=(0, sx * math.radians(-20), 0), bevel=0.007)
        _box(f"{name}_MirrorCap", (0.16, 0.105, 0.060), (x_center + sx * 0.17, yc - 0.56, 0.83), mats["white"], root, bevel=0.022)


def _build_carbon_canopy(mats, root) -> None:
    st = [
        (-1.26, 0.24, 0.14, 0.88, 1.00),
        (-0.82, 0.44, 0.26, 0.86, 1.15),
        (-0.32, 0.56, 0.36, 0.80, 1.19),
        (0.18,  0.58, 0.38, 0.78, 1.16),
        (0.62,  0.54, 0.38, 0.76, 0.95),
        (0.92,  0.48, 0.34, 0.74, 0.78),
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
        if i in (3, 4) and j in (2, 3, 4, 5):
            return 1
        if i in (1, 2) and j in (1, 2, 5, 6):
            return 1
        return 0

    _loft_rings("CarbonCanopy", rings, [mats["carbon"], mats["glass"]], root, subsurf=2, mat_fn=canopy_mat, creases=[("ALL_J", [1, 7], 0.65)])

    # Non-overlapping clean carbon roof snorkel air scoop + separate recessed black intake mouth
    _box("RoofSnorkel", (0.24, 0.40, 0.12), (0.0, -0.48, 1.235), mats["carbon"], root, rot=(math.radians(-6), 0, 0), bevel=0.030)
    _box("SnorkelHole", (0.16, 0.055, 0.072), (0.0, -0.25, 1.235), mats["carbon_matte"], root, bevel=0.008)

    # Central endurance wiper blade on curved windshield
    _box("AeroWiper", (0.020, 0.50, 0.014), (0.08, 0.68, 0.96), mats["carbon_matte"], root, rot=(math.radians(32), 0, math.radians(-18)), bevel=0.003)


def _build_interior(mats, root) -> None:
    _box("CockpitTub", (0.90, 1.24, 0.12), (0.0, 0.0, 0.44), mats["interior"], root, bevel=0.02)
    _box("Dashboard", (0.88, 0.28, 0.22), (0.0, 0.46, 0.72), mats["interior"], root, bevel=0.025)
    _box("TelemetryBar", (0.28, 0.03, 0.075), (0.0, 0.34, 0.78), mats["dash_glow"], root, rot=(math.radians(-18), 0, 0), bevel=0.004)
    _cyl("SteeringCol", 0.026, 0.026, 0.24, 10, (-0.24, 0.36, 0.73), (math.radians(74), 0, 0), mats["carbon"], root)
    _box("SteeringYoke", (0.24, 0.035, 0.11), (-0.24, 0.25, 0.77), mats["carbon"], root, bevel=0.010)
    for sx in (-0.24, 0.24):
        _box(f"SeatShell_{sx}", (0.32, 0.10, 0.46), (sx, -0.24, 0.72), mats["carbon"], root, rot=(math.radians(-24), 0, 0), bevel=0.020)
        _box(f"SeatPad_{sx}", (0.26, 0.38, 0.08), (sx, -0.02, 0.54), mats["interior"], root, bevel=0.015)


def _build_f1_aero_wings(mats, root) -> None:
    # Exposed carbon F1 front wing + twin nose pylons + endplates + dive planes
    _box("FrontWingMain", (1.96, 0.44, 0.036), (0.0, 2.08, 0.160), mats["carbon"], root, bevel=0.010)
    _box("FrontWingFlap", (1.88, 0.22, 0.026), (0.0, 2.16, 0.240), mats["carbon"], root, rot=(math.radians(14), 0, 0), bevel=0.008)
    for sx in (-1, 1):
        _box(f"NosePylon_{sx}", (0.052, 0.36, 0.28), (sx * 0.18, 2.00, 0.30), mats["carbon"], root, rot=(math.radians(-16), 0, 0), bevel=0.008)
        _box(f"FrontEndplate_{sx}", (0.040, 0.46, 0.21), (sx * 0.96, 2.06, 0.235), mats["carbon"], root, rot=(0, sx * math.radians(12), sx * math.radians(-8)), bevel=0.008)
        _box(f"FrontFlick_{sx}", (0.14, 0.22, 0.022), (sx * 0.88, 2.08, 0.315), mats["carbon"], root, rot=(math.radians(-22), sx * math.radians(16), sx * math.radians(-16)), bevel=0.005)
    _box("NoseMouthDark", (0.74, 0.14, 0.22), (0.0, 1.84, 0.295), mats["carbon_matte"], root, bevel=0.010)

    # Massive curved integrated Pearl White rear bridge wing arching cleanly across rear haunches
    bm_w = bmesh.new()
    segs = 18
    w_rings = []
    for k in range(segs + 1):
        u = (k / segs) * 2.0 - 1.0
        x = u * 0.98
        arch_z = 1.06 - (u ** 2) * 0.16
        sweep_y = -1.96 + (u ** 2) * 0.18
        w_rings.append([
            bm_w.verts.new((x, sweep_y + 0.18, arch_z)),
            bm_w.verts.new((x, sweep_y - 0.18, arch_z + 0.036)),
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

    for sx in (-1, 1):
        _box(f"RearStay_{sx}", (0.034, 0.20, 0.24), (sx * 0.34, -1.86, 0.92), mats["carbon"], root, bevel=0.006)
    # Dorsal F1 sharkfin sweeping along the carbon engine cover toward the rear bridge wing
    _box("SharkFin", (0.030, 0.92, 0.24), (0.0, -1.32, 1.07), mats["carbon"], root, rot=(math.radians(-10), 0, 0), bevel=0.008)

    # Sculpted curved twin venturi diffuser tunnels + central aero keel splitter + rear plate
    _box("RearDiffuser", (1.72, 0.48, 0.26), (0.0, -1.90, 0.29), mats["carbon"], root, rot=(math.radians(18), 0, 0), bevel=0.016)
    for sx in (-1.0, 1.0):
        # Outer sweeping venturi tunnel arches (Valkyrie signature rear silhouette!)
        _box(f"DiffTunnelOut_{sx}", (0.042, 0.56, 0.36), (sx * 0.78, -2.02, 0.34), mats["carbon"], root, rot=(math.radians(14), 0, sx * math.radians(-12)), bevel=0.008)
        _box(f"DiffTunnelArch_{sx}", (0.34, 0.46, 0.048), (sx * 0.58, -1.98, 0.46), mats["carbon"], root, rot=(math.radians(18), sx * math.radians(18), 0), bevel=0.012)
        _box(f"DiffTunnelIn_{sx}", (0.032, 0.48, 0.34), (sx * 0.34, -2.03, 0.32), mats["carbon"], root, rot=(math.radians(12), 0, sx * math.radians(8)), bevel=0.006)
    _box("DiffKeelCenter", (0.040, 0.46, 0.34), (0.0, -2.06, 0.30), mats["carbon"], root, rot=(math.radians(8), 0, 0), bevel=0.007)
    _box("RearPlateBack", (0.38, 0.030, 0.16), (0.0, -2.09, 0.56), mats["carbon_matte"], root, bevel=0.004)
    _box("RearPlate", (0.34, 0.022, 0.13), (0.0, -2.106, 0.56), mats["white"], root, bevel=0.002)

    for ex in (-0.11, 0.11):
        _cyl(f"TopExhaust_{ex}", 0.056, 0.056, 0.22, 20, (ex, -1.96, 0.68), (math.radians(82), 0, 0), mats["exhaust"], root)
        _cyl(f"TopExInner_{ex}", 0.044, 0.044, 0.24, 16, (ex, -1.98, 0.68), (math.radians(82), 0, 0), mats["carbon_matte"], root)

    # Recessed twin slatted crimson LED taillights + central F1 rain lamp (no flat bar!)
    for sx in (-1.0, 1.0):
        _box(f"TailHousing_{sx}", (0.48, 0.08, 0.17), (sx * 0.62, -2.08, 0.67), mats["carbon_matte"], root, rot=(0, 0, sx * math.radians(6)), bevel=0.010)
        for kz in (-0.042, 0.0, 0.042):
            for kx in (-0.13, 0.0, 0.13):
                _box(f"TaillightSlat_{sx}_{kx}_{kz}", (0.088, 0.036, 0.022), (sx * 0.62 + kx, -2.118, 0.67 + kz), mats["taillight"], root, bevel=0.003)
    _box("TailCenterRain", (0.20, 0.034, 0.034), (0.0, -2.118, 0.72), mats["taillight"], root, bevel=0.004)


def _build_wheel(name: str, loc, radius: float, width: float, mats, root, is_right: bool):
    pivot = bpy.data.objects.new(name, None)
    pivot.location = loc
    bpy.context.collection.objects.link(pivot)
    pivot.parent = root
    side = 1.0 if is_right else -1.0
    rot_y90 = (0.0, math.radians(90), 0.0)

    # Low-profile hollow Michelin-style tire (zero center cap!)
    bm_t = bmesh.new()
    segs = 38
    hw, hwb = width * 0.5, width * 0.5 - 0.022
    prof = [(-hw, radius * 0.73), (-hw, radius - 0.018), (-hwb, radius), (hwb, radius), (hw, radius - 0.018), (hw, radius * 0.73)]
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

    # Deep recessed dark barrel strictly behind the spokes + outer gunmetal rim lip
    _cyl(f"{name}_Barrel", radius * 0.72, radius * 0.72, width * 0.34, 28, (-side * 0.095, 0, 0), rot_y90, mats["carbon_matte"], pivot)
    lip = _link(f"{name}_Lip", _torus_bm(radius * 0.73, 0.020, 36, 10, axis="X"), mats["gunmetal"], pivot)
    lip.location = (side * width * 0.44, 0, 0)

    # Huge perforated carbon-ceramic brake rotor + monoblock caliper clearly visible through spokes
    _cyl(f"{name}_Rotor", radius * 0.57, radius * 0.57, 0.026, 30, (side * 0.015, 0, 0), rot_y90, mats["rotor"], pivot)
    for k in range(12):
        a = (k / 12) * math.tau
        _cyl(f"{name}_Drill_{k}", 0.010, 0.010, 0.032, 6, (side * 0.017, math.cos(a) * radius * 0.41, math.sin(a) * radius * 0.41), rot_y90, mats["carbon_matte"], pivot)
    _box(f"{name}_Caliper", (0.056, 0.13, 0.22), (side * 0.068, -0.15, 0.05), mats["caliper"], pivot, rot=(math.radians(-18), 0, 0), bevel=0.014)

    # Satin gunmetal 5-split-Y (10 razor-thin forged spoke arms)
    for i in range(5):
        base_a = (i / 5) * math.tau
        for off in (-0.21, 0.21):
            a = base_a + off * 0.52
            sy = math.cos(a) * radius * 0.39
            sz = math.sin(a) * radius * 0.39
            _box(f"{name}_Spoke_{i}_{off}", (0.024, 0.020, radius * 0.67), (side * width * 0.43, sy, sz), mats["gunmetal"], pivot, rot=(base_a + off + math.pi * 0.5, 0, 0), bevel=0.005)

    _cyl(f"{name}_LockRing", 0.076, 0.072, 0.036, 20, (side * width * 0.44, 0, 0), rot_y90, mats["bronze"], pivot)
    _cyl(f"{name}_LockCap", 0.054, 0.048, 0.054, 6, (side * width * 0.46, 0, 0), rot_y90, mats["carbon_matte"], pivot)

    # Toggleable 3D steel diamond-lattice snow chains hugging tire tread & sidewalls!
    bm_c = bmesh.new()
    rc = radius + 0.009
    r_side = radius * 0.85
    hw_c = width * 0.48
    # Inner & outer retention wire hoops
    for hx in (-hw_c, hw_c):
        n_hoop = 28
        prev_ring = None
        first_ring = None
        for i in range(n_hoop):
            a = (i / n_hoop) * math.tau
            pt = Vector((hx, math.cos(a) * r_side, math.sin(a) * r_side))
            next_a = ((i + 1) / n_hoop) * math.tau
            npt = Vector((hx, math.cos(next_a) * r_side, math.sin(next_a) * r_side))
            seg_dir = (npt - pt).normalized()
            up_v = Vector((1, 0, 0))
            side_v = seg_dir.cross(up_v).normalized()
            rad = 0.0075
            ring = [bm_c.verts.new(pt + up_v * (math.cos(k / 4 * math.tau) * rad) + side_v * (math.sin(k / 4 * math.tau) * rad)) for k in range(4)]
            if first_ring is None:
                first_ring = ring
            if prev_ring is not None:
                for k in range(4):
                    kn = (k + 1) % 4
                    bm_c.faces.new((prev_ring[k], prev_ring[kn], ring[kn], ring[k]))
            prev_ring = ring
        if prev_ring is not None and first_ring is not None:
            for k in range(4):
                kn = (k + 1) % 4
                bm_c.faces.new((prev_ring[k], prev_ring[kn], first_ring[kn], first_ring[k]))
    # 14 diamond X-cross steel chain strands across tread + sidewall tension links
    n_cross = 14
    def _add_strand(pts_list, thick=0.0085):
        prev = None
        for idx_p, p_vec in enumerate(pts_list):
            if idx_p < len(pts_list) - 1:
                tan = (pts_list[idx_p + 1] - p_vec).normalized()
            else:
                tan = (p_vec - pts_list[idx_p - 1]).normalized()
            nrm = Vector((0, p_vec.y, p_vec.z)).normalized()
            bi = tan.cross(nrm).normalized()
            ring = [bm_c.verts.new(p_vec + nrm * (math.cos(k / 4 * math.tau) * thick) + bi * (math.sin(k / 4 * math.tau) * thick)) for k in range(4)]
            if prev is not None:
                for k in range(4):
                    kn = (k + 1) % 4
                    bm_c.faces.new((prev[k], prev[kn], ring[kn], ring[k]))
            prev = ring
    for i in range(n_cross):
        a0 = (i / n_cross) * math.tau
        a_mid = ((i + 0.5) / n_cross) * math.tau
        a1 = ((i + 1.0) / n_cross) * math.tau
        # Diagonal cross strand A & B forming diamond steel mesh across tread
        _add_strand([
            Vector((-hw_c, math.cos(a0) * r_side, math.sin(a0) * r_side)),
            Vector((-hw_c * 0.72, math.cos(a0) * rc, math.sin(a0) * rc)),
            Vector((0.0, math.cos(a_mid) * (rc + 0.002), math.sin(a_mid) * (rc + 0.002))),
            Vector((hw_c * 0.72, math.cos(a1) * rc, math.sin(a1) * rc)),
            Vector((hw_c, math.cos(a1) * r_side, math.sin(a1) * r_side)),
        ])
        _add_strand([
            Vector((hw_c, math.cos(a0) * r_side, math.sin(a0) * r_side)),
            Vector((hw_c * 0.72, math.cos(a0) * rc, math.sin(a0) * rc)),
            Vector((0.0, math.cos(a_mid) * (rc + 0.002), math.sin(a_mid) * (rc + 0.002))),
            Vector((-hw_c * 0.72, math.cos(a1) * rc, math.sin(a1) * rc)),
            Vector((-hw_c, math.cos(a1) * r_side, math.sin(a1) * r_side)),
        ])
    bmesh.ops.recalc_face_normals(bm_c, faces=bm_c.faces)
    _link(f"Chains_{name}", bm_c, mats["chain"], pivot, smooth=False)
    return pivot


def build_valkyrie_hypercar() -> bpy.types.Object:
    root = bpy.data.objects.new("Northstar_GTR_Rally", None)
    bpy.context.collection.objects.link(root)
    mats = _make_materials()
    _build_central_tub_and_nose(mats, root)
    for sx, tag in ((-1.0, "L"), (1.0, "R")):
        _build_fender_arch_pod(f"Fender_F_{tag}", sx, 1.38, 0.36, 0.84, 1.05, 0.44, 0.86, is_rear=False, mats=mats, root=root)
        _build_fender_arch_pod(f"Fender_R_{tag}", sx, -1.36, 0.39, 0.89, 1.24, 0.52, 0.95, is_rear=True, mats=mats, root=root)
    _build_carbon_canopy(mats, root)
    _build_interior(mats, root)
    _build_f1_aero_wings(mats, root)
    _build_wheel("Wheel_FL", (-0.91, 1.38, 0.36), 0.36, 0.27, mats, root, is_right=False)
    _build_wheel("Wheel_FR", (0.91, 1.38, 0.36), 0.36, 0.27, mats, root, is_right=True)
    _build_wheel("Wheel_RL", (-0.95, -1.36, 0.39), 0.39, 0.31, mats, root, is_right=False)
    _build_wheel("Wheel_RR", (0.95, -1.36, 0.39), 0.39, 0.31, mats, root, is_right=True)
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
            ("preview_front.png", (4.3, 4.7, 1.25), 50.0),
            ("preview_angle.png", (-4.4, -4.5, 1.38), 46.0),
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
