"""Reusable headless Blender (bpy) helpers compatible with Blender 4.5+ and 5.x."""

from __future__ import annotations

import argparse
import math
import os
import sys
from typing import Iterable, Tuple

import bpy
from mathutils import Vector


def parse_script_args(parser: argparse.ArgumentParser) -> argparse.Namespace:
    """Parse CLI arguments passed after '--' when invoked by Blender."""
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []
    return parser.parse_args(argv)


def reset_scene() -> bpy.types.Scene:
    """Clear all objects, meshes, materials, cameras, and lights without reloading factory settings."""
    scene = bpy.context.scene

    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)

    for block_collection in (
        bpy.data.meshes,
        bpy.data.curves,
        bpy.data.materials,
        bpy.data.cameras,
        bpy.data.lights,
        bpy.data.images,
    ):
        for block in list(block_collection):
            if block.users == 0:
                block_collection.remove(block)

    return scene


def _enable_cycles_devices(scene: bpy.types.Scene, device_preference: Iterable[str]) -> str:
    """Enable the best available Cycles compute device and return the chosen backend name."""
    prefs_addon = bpy.context.preferences.addons.get("cycles")
    if prefs_addon is None:
        scene.cycles.device = "CPU"
        return "CPU"

    prefs = prefs_addon.preferences

    for candidate in device_preference:
        backend = candidate.upper()
        if backend == "CPU":
            scene.cycles.device = "CPU"
            return "CPU"

        try:
            prefs.compute_device_type = backend
            if hasattr(prefs, "refresh_devices"):
                prefs.refresh_devices()
            else:
                prefs.get_devices()
        except Exception:
            continue

        matched = [d for d in prefs.devices if d.type == backend]
        if matched:
            for dev in prefs.devices:
                dev.use = dev.type == backend
            scene.cycles.device = "GPU"
            return backend

    scene.cycles.device = "CPU"
    return "CPU"


def configure_cycles(
    scene: bpy.types.Scene,
    samples: int = 64,
    res_x: int = 1280,
    res_y: int = 720,
    device_preference: Tuple[str, ...] = ("OPTIX", "CUDA", "CPU"),
    fps: int = 24,
) -> str:
    """Configure Cycles for headless cloud GPU rendering with denoising and AgX tone mapping."""
    scene.render.engine = "CYCLES"
    chosen_backend = _enable_cycles_devices(scene, device_preference)

    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 6
    scene.cycles.transparent_max_bounces = 6

    scene.cycles.use_denoising = True
    preferred_denoiser = "OPTIX" if chosen_backend == "OPTIX" else "OPENIMAGEDENOISE"
    try:
        scene.cycles.denoiser = preferred_denoiser
    except Exception:
        try:
            scene.cycles.denoiser = "OPENIMAGEDENOISE"
        except Exception:
            scene.cycles.use_denoising = False

    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.fps = fps
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = False
    scene.render.use_persistent_data = True

    # Color management: prefer AgX (Blender 4.x/5.x), fallback to Filmic
    try:
        scene.view_settings.view_transform = "AgX"
        try:
            scene.view_settings.look = "AgX - Medium High Contrast"
        except Exception:
            scene.view_settings.look = "None"
    except Exception:
        try:
            scene.view_settings.view_transform = "Filmic"
        except Exception:
            pass
    scene.view_settings.exposure = 0.0

    print(f"[blender_utils] Cycles configured: backend={chosen_backend}, samples={samples}, res={res_x}x{res_y}")
    return chosen_backend


def ensure_node_tree(datablock) -> bpy.types.NodeTree:
    """Safely obtain a node tree without emitting unnecessary warnings on Blender 5.x."""
    if getattr(datablock, "node_tree", None) is None:
        datablock.use_nodes = True
    return datablock.node_tree


def set_bsdf_input(bsdf: bpy.types.Node, names: Iterable[str], value) -> None:
    """Set the first matching input socket on a Principled BSDF node."""
    for name in names:
        sock = bsdf.inputs.get(name)
        if sock is not None:
            sock.default_value = value
            return


def make_principled_material(
    name: str,
    base_color=(0.8, 0.8, 0.8, 1.0),
    metallic: float = 0.0,
    roughness: float = 0.4,
    coat: float = 0.0,
    coat_roughness: float = 0.1,
    transmission: float = 0.0,
    ior: float = 1.45,
    emission_color=None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    """Create a Principled BSDF material compatible across Blender 4.x and 5.x."""
    mat = bpy.data.materials.new(name=name)
    tree = ensure_node_tree(mat)
    nodes = tree.nodes
    links = tree.links
    nodes.clear()

    output = nodes.new("ShaderNodeOutputMaterial")
    output.location = (300, 0)

    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)

    set_bsdf_input(bsdf, ["Base Color"], base_color)
    set_bsdf_input(bsdf, ["Metallic"], metallic)
    set_bsdf_input(bsdf, ["Roughness"], roughness)
    set_bsdf_input(bsdf, ["IOR"], ior)
    set_bsdf_input(bsdf, ["Coat Weight", "Clearcoat"], coat)
    set_bsdf_input(bsdf, ["Coat Roughness", "Clearcoat Roughness"], coat_roughness)
    set_bsdf_input(bsdf, ["Transmission Weight", "Transmission"], transmission)
    if emission_color is not None and emission_strength > 0.0:
        set_bsdf_input(bsdf, ["Emission Color", "Emission"], emission_color)
        set_bsdf_input(bsdf, ["Emission Strength"], emission_strength)

    links.new(bsdf.outputs["BSDF"], output.inputs["Surface"])
    return mat


def setup_studio_world(scene: bpy.types.Scene, top_color=(0.03, 0.05, 0.10, 1.0), bottom_color=(0.008, 0.01, 0.018, 1.0), strength: float = 0.9) -> None:
    """Build a subtle vertical gradient world shader for clean studio reflections."""
    world = scene.world or bpy.data.worlds.new("StudioWorld")
    scene.world = world
    tree = ensure_node_tree(world)
    nodes = tree.nodes
    links = tree.links
    nodes.clear()

    tex_coord = nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-600, 0)

    separate = nodes.new("ShaderNodeSeparateXYZ")
    separate.location = (-400, 0)

    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.location = (-180, 0)
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = bottom_color
    ramp.color_ramp.elements[1].position = 0.65
    ramp.color_ramp.elements[1].color = top_color

    bg = nodes.new("ShaderNodeBackground")
    bg.location = (120, 0)
    bg.inputs["Strength"].default_value = strength

    out = nodes.new("ShaderNodeOutputWorld")
    out.location = (320, 0)

    links.new(tex_coord.outputs["Generated"], separate.inputs["Vector"])
    links.new(separate.outputs["Z"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], bg.inputs["Color"])
    links.new(bg.outputs["Background"], out.inputs["Surface"])


def aim_object_at(obj: bpy.types.Object, target: Tuple[float, float, float]) -> None:
    """Rotate an object (camera or light) so its -Z axis points at target."""
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def create_area_light(
    name: str,
    location: Tuple[float, float, float],
    target: Tuple[float, float, float],
    energy: float,
    color=(1.0, 1.0, 1.0),
    size: float = 2.0,
) -> bpy.types.Object:
    """Create and aim an area light."""
    light_data = bpy.data.lights.new(name=name, type="AREA")
    light_data.energy = energy
    light_data.color = color
    light_data.size = size
    light_obj = bpy.data.objects.new(name=name, object_data=light_data)
    bpy.context.collection.objects.link(light_obj)
    light_obj.location = location
    aim_object_at(light_obj, target)
    return light_obj


def create_studio_lighting(target: Tuple[float, float, float] = (0.0, 0.0, 1.1)) -> None:
    """Add a balanced three-point studio rig with subtle cool/warm separation."""
    create_area_light(
        "KeyLight",
        location=(4.6, -4.4, 4.2),
        target=target,
        energy=420.0,
        color=(1.0, 0.96, 0.92),
        size=3.2,
    )
    create_area_light(
        "FillLight",
        location=(-5.2, -3.2, 2.8),
        target=target,
        energy=140.0,
        color=(0.72, 0.86, 1.0),
        size=4.5,
    )
    create_area_light(
        "RimLight",
        location=(-1.4, 5.2, 3.6),
        target=target,
        energy=320.0,
        color=(0.55, 0.78, 1.0),
        size=2.6,
    )


def create_camera(
    name: str,
    location: Tuple[float, float, float],
    target: Tuple[float, float, float] = (0.0, 0.0, 1.1),
    lens: float = 45.0,
) -> bpy.types.Object:
    """Create a camera aimed at target."""
    cam_data = bpy.data.cameras.new(name=name)
    cam_data.lens = lens
    cam_obj = bpy.data.objects.new(name=name, object_data=cam_data)
    bpy.context.collection.objects.link(cam_obj)
    cam_obj.location = location
    aim_object_at(cam_obj, target)
    return cam_obj


def animate_turntable_camera(
    scene: bpy.types.Scene,
    camera: bpy.types.Object,
    target: Tuple[float, float, float] = (0.0, 0.0, 1.1),
    radius: float = 6.2,
    height: float = 2.6,
    frames: int = 48,
) -> None:
    """Create a smooth 360-degree camera orbit using linear frame sampling."""
    scene.frame_start = 1
    scene.frame_end = frames
    for frame in range(1, frames + 1):
        angle = (2.0 * math.pi * (frame - 1)) / frames - (math.pi / 2.0)
        camera.location = (
            target[0] + radius * math.cos(angle),
            target[1] + radius * math.sin(angle),
            height,
        )
        aim_object_at(camera, target)
        camera.keyframe_insert(data_path="location", frame=frame)
        camera.keyframe_insert(data_path="rotation_euler", frame=frame)


def export_glb(filepath: str) -> bool:
    """Export mesh objects in the current scene to binary glTF (.glb) for browser viewing."""
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    mesh_count = 0
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH":
            obj.select_set(True)
            mesh_count += 1

    if mesh_count == 0:
        print("[blender_utils] No mesh objects to export.")
        return False

    try:
        bpy.ops.export_scene.gltf(
            filepath=filepath,
            export_format="GLB",
            use_selection=True,
            export_apply=True,
        )
        print(f"[blender_utils] Exported GLB: {filepath}")
        return True
    except Exception as exc:
        print(f"[blender_utils] GLB export skipped ({exc}).")
        return False
