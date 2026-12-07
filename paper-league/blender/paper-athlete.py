"""
The paper athlete, built in Blender.

Run from the project root:

    blender --background --python blender/paper-athlete.py

It writes public/assets/blender/paper-athlete.glb. Every part is folded card:
an empty joint with a cube or cylinder mesh parented to it, four paper
materials, a BallSocket empty on the right palm for a carried ball, and six
actions (idle, ready, swing, pickup, celebrate, shoot) stashed as
NLA tracks named after the clip so the glTF exporter writes one animation per
clip. The names, clip lengths and loop flags mirror shared/paper-athlete.js,
which the game and the Node exporter read.

Blender is Z up and the athlete faces -Y; the glTF exporter turns that into
the Y-up, +Z-forward asset the browser loads with GLTFLoader.
"""

import math
import os

import bpy

FPS = 24
OUT = os.path.join(os.getcwd(), "public", "assets", "blender", "paper-athlete.glb")

CREAM = "#f7edda"
# The cut edge is a clear step darker than the face, so every card reads as
# card stock with a visible thickness, not a flat-shaded box.
EDGE = "#c9ad82"
INK = "#2b2a38"
ACCENT = "#ff6a3d"

CLIPS = {
    # name: (seconds, loops)
    "idle": (2.0, True),
    "ready": (1.2, True),
    "swing": (0.8, False),
    "pickup": (1.6, False),
    "celebrate": (1.8, False),
    "shoot": (1.25, False),
}

JOINTS = [
    "Hips", "Torso", "Head",
    "ArmL", "ForearmL", "HandL",
    "ArmR", "ForearmR", "HandR", "Racket", "BallSocket",
    "ThighL", "ShinL", "FootL",
    "ThighR", "ShinR", "FootR",
]

D = math.radians


def clear():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 0


def material(name, color, roughness):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (
            int(color[1:3], 16) / 255,
            int(color[3:5], 16) / 255,
            int(color[5:7], 16) / 255,
            1.0,
        )
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = 0.0
    return mat


MATS = {}


def empty(name, parent=None, location=(0.0, 0.0, 0.0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.05
    obj.parent = parent
    obj.location = location
    return obj


def cube(name, parent, size, location, materials, rotation=(0.0, 0.0, 0.0)):
    """A scaled cube: `size` is (x, depth along Y, height along Z)."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.parent = parent
    obj.location = location
    obj.rotation_euler = rotation
    obj.scale = (size[0], size[1], size[2])
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.select_set(False)
    for mat in materials:
        obj.data.materials.append(mat)
    # Blender is Z-up: a card's front and back face ±Y (its depth) and its
    # cut sides ±X/±Z, so the ±Y faces are cream. The Node exporter builds
    # the same rig in three's Y-up, where that is the card's front at ±Z.
    for poly in obj.data.polygons:
        poly.material_index = 1 if len(materials) > 1 and abs(poly.normal.y) > 0.5 else 0
    return obj


def disc(name, parent, radius, thickness, location, rotation):
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=radius, depth=thickness, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.parent = parent
    obj.location = location
    obj.rotation_euler = rotation
    obj.data.materials.append(MATS["edge"])
    obj.data.materials.append(MATS["cream"])
    # A disc's flat faces are the cylinder's caps (±Y once it is turned to
    # face the camera), so the caps are cream and the rim is the cut edge.
    for poly in obj.data.polygons:
        poly.material_index = 1 if abs(poly.normal.y) > 0.5 else 0
    return obj


def build():
    global MATS
    MATS = {
        "cream": material("Paper Cream", CREAM, 0.94),
        "edge": material("Paper Edge", EDGE, 0.94),
        "ink": material("Paper Ink", INK, 0.82),
        "accent": material("Paper Accent", ACCENT, 0.9),
    }
    cream_edge = [MATS["edge"], MATS["cream"]]
    edge = [MATS["edge"]]
    ink = [MATS["ink"]]
    accent = [MATS["accent"]]

    root = empty("PaperAthlete")
    hips = empty("Hips", root, (0.0, 0.0, 0.93))
    cube("HipsBox", hips, (0.34, 0.22, 0.20), (0.0, 0.0, 0.0), cream_edge)

    torso = empty("Torso", hips)
    cube("TorsoBox", torso, (0.38, 0.24, 0.52), (0.0, 0.0, 0.28), cream_edge)
    cube("Sash", torso, (0.09, 0.02, 0.36), (0.05, -0.125, 0.30), accent)
    cube("Collar", torso, (0.24, 0.16, 0.05), (0.0, 0.0, 0.53), accent)

    head = empty("Head", torso, (0.0, 0.0, 0.58))
    cube("HeadBox", head, (0.26, 0.26, 0.28), (0.0, 0.0, 0.14), cream_edge)
    cube("HairFold", head, (0.27, 0.27, 0.035), (0.0, 0.0, 0.285), ink)
    cube("EyeL", head, (0.034, 0.012, 0.048), (0.062, -0.132, 0.16), ink)
    cube("EyeR", head, (0.034, 0.012, 0.048), (-0.062, -0.132, 0.16), ink)
    cube("NoseFold", head, (0.035, 0.02, 0.035), (0.0, -0.135, 0.085), edge)

    arm = {}
    for side, x in (("L", 0.245), ("R", -0.245)):
        upper = empty(f"Arm{side}", torso, (x, 0.0, 0.455))
        cube(f"Arm{side}Box", upper, (0.125, 0.135, 0.30), (0.0, 0.0, -0.14), cream_edge)
        fore = empty(f"Forearm{side}", upper, (0.0, 0.0, -0.30))
        cube(f"Forearm{side}Box", fore, (0.11, 0.12, 0.27), (0.0, 0.0, -0.125), cream_edge)
        hand = empty(f"Hand{side}", fore, (0.0, 0.0, -0.27))
        cube(f"Hand{side}Box", hand, (0.105, 0.105, 0.12), (0.0, 0.0, -0.05), cream_edge)
        arm[side] = {"upper": upper, "fore": fore, "hand": hand}

    racket = empty("Racket", arm["R"]["hand"], (0.0, 0.02, -0.10))
    cube("RacketHandle", racket, (0.04, 0.03, 0.24), (0.0, 0.0, -0.10), edge)
    cube("RacketThroat", racket, (0.09, 0.024, 0.08), (0.0, 0.0, -0.24), cream_edge)
    disc("RacketHead", racket, 0.155, 0.014, (0.0, 0.0, -0.385), (math.pi / 2, 0.0, 0.0))
    for i in (-1, 0, 1):
        cube(f"StringV{i + 2}", racket, (0.006, 0.006, 0.282), (i * 0.062, 0.009, -0.385), ink)
        cube(f"StringH{i + 2}", racket, (0.282, 0.006, 0.006), (0.0, 0.009, -0.385 + i * 0.062), ink)

    # The ball attachment: an empty on the palm side of the right hand, so a
    # basketball's surface sits on the palm (forward is -Y in Blender).
    empty("BallSocket", arm["R"]["hand"], (0.0, -(0.106 + 0.0525), -0.07))

    for side, x, toe in (("L", 0.115, 0.08), ("R", -0.115, -0.08)):
        thigh = empty(f"Thigh{side}", hips, (x, 0.0, 0.0))
        cube(f"Thigh{side}Box", thigh, (0.15, 0.16, 0.44), (0.0, 0.0, -0.22), cream_edge)
        shin = empty(f"Shin{side}", thigh, (0.0, 0.0, -0.44))
        cube(f"Shin{side}Box", shin, (0.13, 0.14, 0.42), (0.0, 0.0, -0.21), cream_edge)
        foot = empty(f"Foot{side}", shin, (0.0, 0.0, -0.42))
        cube(f"Foot{side}Box", foot, (0.14, 0.26, 0.075), (0.0, -0.045, -0.037), cream_edge, rotation=(0.0, 0.0, toe))
        # A darker sole slab whose underside is the floor: heel and toe both touch.
        cube(f"Sole{side}Box", foot, (0.15, 0.27, 0.018), (0.0, -0.045, -0.066), ink, rotation=(0.0, 0.0, toe))

    return {obj.name: obj for obj in bpy.data.objects if obj.name in JOINTS}


# Every joint's natural stance, in Blender's X (right), Y (forward is -Y),
# Z (up) axes. The hips also carry a location.
STANCE = {
    "Hips": (0.0, 0.0, 0.0),
    "Torso": (D(1), 0.0, 0.0),
    "Head": (D(-1), 0.0, 0.0),
    "ArmL": (D(3), D(7), 0.0),
    "ForearmL": (D(-9), 0.0, 0.0),
    "HandL": (0.0, 0.0, 0.0),
    "ArmR": (D(3), D(-7), 0.0),
    "ForearmR": (D(-9), 0.0, 0.0),
    "HandR": (0.0, 0.0, 0.0),
    "Racket": (D(5), 0.0, 0.0),
    "ThighL": (D(1), 0.0, D(-1)),
    "ShinL": (D(2), 0.0, 0.0),
    "FootL": (D(-2), 0.0, 0.0),
    "ThighR": (D(1), 0.0, D(1)),
    "ShinR": (D(2), 0.0, 0.0),
    "FootR": (D(-2), 0.0, 0.0),
}
STANCE_HIPS = (0.0, 0.0, 0.93)

READY = {
    "Hips": (D(2), 0.0, 0.0),
    "Torso": (D(11), 0.0, 0.0),
    "Head": (D(-9), 0.0, 0.0),
    "ArmL": (D(-28), D(-9), 0.0),
    "ForearmL": (D(-26), 0.0, 0.0),
    "ArmR": (D(-28), D(9), 0.0),
    "ForearmR": (D(-26), 0.0, 0.0),
    "Racket": (D(19), 0.0, 0.0),
    "ThighL": (D(-13), 0.0, D(-2)),
    "ShinL": (D(29), 0.0, 0.0),
    "FootL": (D(-16), 0.0, 0.0),
    "ThighR": (D(-13), 0.0, D(2)),
    "ShinR": (D(29), 0.0, 0.0),
    "FootR": (D(-16), 0.0, 0.0),
}
READY_HIPS = (0.0, 0.0, -0.03)

# Each clip is a list of (seconds, joint offsets, hip offsets); offsets are
# added to the stance (idle) or the ready pose (the other four).
FRAMES = {
    "idle": [
        (0.0, {}, (0.0, 0.0, 0.0)),
        (0.5, {"Torso": (D(2), D(2), 0.0), "Head": (D(-2), D(-3), 0.0), "ArmL": (D(2), 0.0, 0.0), "ArmR": (D(2), 0.0, 0.0)}, (0.0, 0.0, 0.006)),
        (1.0, {"Torso": (D(1), 0.0, 0.0)}, (0.0, 0.0, -0.003)),
        (1.5, {"Torso": (D(2), D(-2), 0.0), "Head": (D(-2), D(3), 0.0), "ArmL": (D(2), 0.0, 0.0), "ArmR": (D(2), 0.0, 0.0)}, (0.0, 0.0, 0.006)),
        (2.0, {}, (0.0, 0.0, 0.0)),
    ],
    "ready": [
        (0.0, {}, (0.0, 0.0, 0.0)),
        (0.6, {"Torso": (D(4), 0.0, 0.0), "Head": (D(-2), 0.0, 0.0)}, (0.0, 0.0, -0.008)),
        (1.2, {}, (0.0, 0.0, 0.0)),
    ],
    "swing": [
        (0.0, {}, (0.0, 0.0, 0.0)),
        (0.14, {"Torso": (D(3), 0.0, D(-29)), "Head": (0.0, 0.0, D(14)), "ArmR": (D(-31), D(20), 0.0), "ForearmR": (D(-11), 0.0, 0.0)}, (0.0, 0.0, 0.01)),
        (0.30, {"Torso": (D(4), 0.0, D(29)), "Head": (0.0, 0.0, D(-14)), "ArmR": (D(3), D(-54), 0.0), "ForearmR": (D(29), 0.0, 0.0)}, (0.0, -0.01, 0.0)),
        (0.50, {"Torso": (D(1), 0.0, D(36)), "ArmR": (D(8), D(-66), 0.0), "ForearmR": (D(17), 0.0, 0.0)}, (0.0, -0.01, 0.0)),
        (0.80, {}, (0.0, 0.0, 0.0)),
    ],
    "pickup": [
        (0.0, {}, (0.0, 0.0, 0.0)),
        (0.35, {"Torso": (D(26), 0.0, 0.0), "Head": (D(-12), 0.0, 0.0), "ThighL": (D(-17), 0.0, 0.0), "ThighR": (D(-17), 0.0, 0.0), "ShinL": (D(26), 0.0, 0.0), "ShinR": (D(26), 0.0, 0.0), "FootL": (D(-9), 0.0, 0.0), "FootR": (D(-9), 0.0, 0.0), "ArmL": (D(23), D(13), 0.0), "ArmR": (D(23), D(-13), 0.0), "ForearmL": (D(23), 0.0, 0.0), "ForearmR": (D(23), 0.0, 0.0)}, (0.0, -0.02, -0.16)),
        (0.65, {"Torso": (D(40), 0.0, 0.0), "Head": (D(-20), 0.0, 0.0), "ThighL": (D(-31), 0.0, 0.0), "ThighR": (D(-31), 0.0, 0.0), "ShinL": (D(43), 0.0, 0.0), "ShinR": (D(43), 0.0, 0.0), "FootL": (D(-14), 0.0, 0.0), "FootR": (D(-14), 0.0, 0.0), "ArmL": (D(32), D(17), 0.0), "ArmR": (D(32), D(-17), 0.0), "ForearmL": (D(29), 0.0, 0.0), "ForearmR": (D(29), 0.0, 0.0)}, (0.0, -0.03, -0.32)),
        (1.0, {"Torso": (D(38), 0.0, 0.0), "Head": (D(-18), 0.0, 0.0), "ThighL": (D(-30), 0.0, 0.0), "ThighR": (D(-30), 0.0, 0.0), "ShinL": (D(41), 0.0, 0.0), "ShinR": (D(41), 0.0, 0.0), "FootL": (D(-13), 0.0, 0.0), "FootR": (D(-13), 0.0, 0.0), "ArmL": (D(30), D(16), 0.0), "ArmR": (D(30), D(-16), 0.0), "ForearmL": (D(27), 0.0, 0.0), "ForearmR": (D(27), 0.0, 0.0)}, (0.0, -0.03, -0.30)),
        (1.35, {"Torso": (D(17), 0.0, 0.0), "Head": (D(-8), 0.0, 0.0), "ThighL": (D(-14), 0.0, 0.0), "ThighR": (D(-14), 0.0, 0.0), "ShinL": (D(20), 0.0, 0.0), "ShinR": (D(20), 0.0, 0.0), "FootL": (D(-7), 0.0, 0.0), "FootR": (D(-7), 0.0, 0.0), "ArmL": (D(14), D(8), 0.0), "ArmR": (D(14), D(-8), 0.0), "ForearmL": (D(13), 0.0, 0.0), "ForearmR": (D(13), 0.0, 0.0)}, (0.0, -0.01, -0.14)),
        (1.6, {}, (0.0, 0.0, 0.0)),
    ],
    # Hoops: gather -> set -> snap -> follow-through, on the Canvas hoopsShot beats.
    # Negative X raises an arm forward; a negative forearm X flexes the elbow.
    "shoot": [
        (0.0, {}, (0.0, 0.0, 0.0)),
        (0.28, {"Torso": (D(12), 0.0, 0.0), "Head": (D(-8), 0.0, 0.0), "ThighL": (D(-25), 0.0, 0.0), "ThighR": (D(-25), 0.0, 0.0), "ShinL": (D(38), 0.0, 0.0), "ShinR": (D(38), 0.0, 0.0), "FootL": (D(-13), 0.0, 0.0), "FootR": (D(-13), 0.0, 0.0), "ArmR": (D(-40), 0.0, 0.0), "ForearmR": (D(-60), 0.0, 0.0), "ArmL": (D(-40), D(10), 0.0), "ForearmL": (D(-60), 0.0, 0.0)}, (0.0, -0.01, -0.12)),
        (0.46, {"Torso": (D(-2), 0.0, 0.0), "Head": (D(-14), 0.0, 0.0), "ThighL": (D(-6), 0.0, 0.0), "ThighR": (D(-6), 0.0, 0.0), "ShinL": (D(8), 0.0, 0.0), "ShinR": (D(8), 0.0, 0.0), "ArmR": (D(-85), 0.0, 0.0), "ForearmR": (D(-45), 0.0, 0.0), "HandR": (D(-25), 0.0, 0.0), "ArmL": (D(-75), D(14), 0.0), "ForearmL": (D(-40), 0.0, 0.0)}, (0.0, 0.0, -0.02)),
        (0.51, {"Torso": (D(-4), 0.0, 0.0), "Head": (D(-16), 0.0, 0.0), "ArmR": (D(-95), 0.0, 0.0), "ForearmR": (D(-5), 0.0, 0.0), "HandR": (D(45), 0.0, 0.0), "ArmL": (D(-70), D(18), 0.0), "ForearmL": (D(-30), 0.0, 0.0)}, (0.0, 0.0, 0.03)),
        (0.78, {"Torso": (D(-3), 0.0, 0.0), "Head": (D(-14), 0.0, 0.0), "ArmR": (D(-100), 0.0, 0.0), "ForearmR": (0.0, 0.0, 0.0), "HandR": (D(70), 0.0, 0.0), "ArmL": (D(-55), D(14), 0.0), "ForearmL": (D(-20), 0.0, 0.0)}, (0.0, 0.0, 0.01)),
        (1.05, {"Torso": (D(4), 0.0, 0.0), "ThighL": (D(-8), 0.0, 0.0), "ThighR": (D(-8), 0.0, 0.0), "ShinL": (D(12), 0.0, 0.0), "ShinR": (D(12), 0.0, 0.0), "ArmR": (D(-30), 0.0, 0.0), "ForearmR": (D(-20), 0.0, 0.0), "HandR": (D(10), 0.0, 0.0)}, (0.0, 0.0, -0.03)),
        (1.25, {}, (0.0, 0.0, 0.0)),
    ],
    "celebrate": [
        (0.0, {}, (0.0, 0.0, 0.0)),
        # arms up and out, clear of the face; the torso lifts and the head stays visible
        (0.30, {"Torso": (D(-16), 0.0, 0.0), "Head": (D(-18), 0.0, 0.0), "ArmL": (D(20), D(-150), 0.0), "ArmR": (D(20), D(150), 0.0), "ForearmL": (D(25), 0.0, 0.0), "ForearmR": (D(25), 0.0, 0.0)}, (0.0, 0.0, 0.01)),
        (0.55, {"ArmL": (D(20), D(-150), 0.0), "ArmR": (D(20), D(150), 0.0)}, (0.0, 0.0, 0.07)),
        (0.80, {"Torso": (D(-16), 0.0, 0.0), "Head": (D(-18), 0.0, 0.0), "ArmL": (D(20), D(-150), 0.0), "ArmR": (D(20), D(150), 0.0), "ForearmL": (D(25), 0.0, 0.0), "ForearmR": (D(25), 0.0, 0.0)}, (0.0, 0.0, 0.0)),
        (1.05, {"Torso": (D(-16), 0.0, 0.0), "Head": (D(-18), 0.0, 0.0), "ArmL": (D(20), D(-140), 0.0), "ArmR": (D(20), D(140), 0.0), "ForearmL": (D(25), 0.0, 0.0), "ForearmR": (D(25), 0.0, 0.0)}, (0.0, 0.0, 0.05)),
        (1.35, {"Torso": (D(-16), 0.0, 0.0), "Head": (D(-18), 0.0, 0.0), "ArmL": (D(20), D(-150), 0.0), "ArmR": (D(20), D(150), 0.0), "ForearmL": (D(25), 0.0, 0.0), "ForearmR": (D(25), 0.0, 0.0)}, (0.0, 0.0, 0.0)),
        (1.80, {}, (0.0, 0.0, 0.0)),
    ],
}


def plus(base, offset):
    return tuple(base[i] + offset[i] for i in range(3))


def pose_of(name, clip):
    """The full rotation and hip location of a joint at one clip frame."""
    if clip == "idle":
        base = STANCE.get(name, (0.0, 0.0, 0.0))
        hips = STANCE_HIPS
    else:
        base = plus(STANCE.get(name, (0.0, 0.0, 0.0)), READY.get(name, (0.0, 0.0, 0.0)))
        hips = tuple(STANCE_HIPS[i] + READY_HIPS[i] for i in range(3))
    return base, hips


def key_actions(joints):
    timed = {}

    for clip, frames in FRAMES.items():
        seconds, _loops = CLIPS[clip]
        for jname in JOINTS:
            obj = joints[jname]
            obj.rotation_mode = "XYZ"
            action = bpy.data.actions.new(f"{jname}|{clip}")
            action.use_fake_user = True
            obj.animation_data_create()
            obj.animation_data.action = action
            for t, offsets, hip_offsets in frames:
                frame = round(t * FPS)
                rot, hips = pose_of(jname, clip)
                obj.rotation_euler = plus(rot, offsets.get(jname, (0.0, 0.0, 0.0)))
                obj.keyframe_insert(data_path="rotation_euler", frame=frame)
                if jname == "Hips":
                    obj.location = (hips[0] + hip_offsets[0], hips[1] + hip_offsets[1], hips[2] + hip_offsets[2])
                    obj.keyframe_insert(data_path="location", frame=frame)
            obj.animation_data.action = None
            track = obj.animation_data.nla_tracks.new()
            track.name = clip
            strip = track.strips.new(clip, 0, action)
            strip.name = clip
            timed.setdefault(clip, []).append(strip)
    return timed


def export():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format="GLB",
        use_selection=False,
        export_apply=False,
        export_animations=True,
        export_animation_mode="NLA_TRACKS",
        export_yup=True,
    )
    print(f"wrote {OUT}")


def main():
    clear()
    joints = build()
    key_actions(joints)
    export()


if __name__ == "__main__":
    main()
