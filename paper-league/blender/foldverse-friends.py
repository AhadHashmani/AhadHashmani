"""The Foldverse friends, authored in Blender.

Five folded-paper animals that stand in for Kaleydo World's little athletes:
Pip the Fox (tennis), Waddles the Penguin (bowling), Stilts the Crane
(archery), Hops the Rabbit (sword duel) and Bruno the Bear (home run derby).

The games keep every Kaleydo rule, arena and animation state; only the visible
character changes. Each friend is a handful of cut cards hinged at empty
joints, exactly like `blender/paper-athlete.py`: a rotation folds the sheet at
that hinge instead of bending a skinned tube. The four actions (idle, move,
swing, celebrate) are exported as glTF animations.

This is the canonical source. Blender is not installed on the build machine, so
`tools/build-foldverse-friends.mjs` builds the same rig with three's
GLTFExporter and writes the checked-in GLBs the browser loads; run this script
in Blender with:

    blender --background --python blender/foldverse-friends.py
"""

import math
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "public", "assets", "blender", "foldverse")

FRIENDS = [
    dict(slug="pip-the-fox", sport="tennis", animal="fox", name="Pip the Fox",
         main="#ff8a4c", shade="#d9692f", belly="#fff1d8", ink="#2b2a38", accent="#ffc94d"),
    dict(slug="waddles-the-penguin", sport="bowling", animal="penguin", name="Waddles the Penguin",
         main="#2f3e5c", shade="#1f2a40", belly="#fdf7ea", ink="#1a1a26", accent="#ffb347"),
    dict(slug="stilts-the-crane", sport="archery", animal="crane", name="Stilts the Crane",
         main="#fdf7ea", shade="#e3d2b0", belly="#ffffff", ink="#2b2a38", accent="#d94a22"),
    dict(slug="hops-the-rabbit", sport="duel", animal="rabbit", name="Hops the Rabbit",
         main="#f4e6cf", shade="#dcc6a4", belly="#fffaf0", ink="#2b2a38", accent="#ff8fa3"),
    dict(slug="bruno-the-bear", sport="baseball", animal="bear", name="Bruno the Bear",
         main="#a9744a", shade="#7d5232", belly="#e9d3b4", ink="#2b2a38", accent="#ffc94d"),
]

CLIPS = {"idle": 2.4, "move": 0.9, "swing": 0.95, "celebrate": 1.8}
JOINTS = ["Body", "Head", "ArmL", "ArmR", "LegL", "LegR", "Tail"]

MATS = {}


def material(name, color, roughness=0.95):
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


def joint(name, parent, x=0.0, y=0.0, z=0.0):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.empty_display_type = "PLAIN_AXES"
    obj.empty_display_size = 0.05
    obj.parent = parent
    obj.location = (x, y, z)
    return obj


def card(name, parent, size, at, front, side, rotation=(0.0, 0.0, 0.0)):
    """A cut card: a flat-shaded box in two paper materials."""
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.parent = parent
    obj.location = at
    obj.rotation_euler = rotation
    obj.scale = size
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.select_set(False)
    obj.data.materials.append(MATS[side])
    obj.data.materials.append(MATS[front])
    # Blender is Z-up: a card's front and back face +Y/-Y and its cut sides
    # face +X/-X and +Z/-Z, so the +Y/-Y faces are the paper front.
    for poly in obj.data.polygons:
        poly.material_index = 1 if abs(poly.normal.y) > 0.5 else 0
    return obj


def fold(name, parent, radius, height, at, mat, rotation=(0.0, 0.0, 0.0)):
    """A folded triangle: a three-sided cone (an ear, a wing tip)."""
    bpy.ops.mesh.primitive_cone_add(vertices=3, radius1=radius, depth=height, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.parent = parent
    obj.location = at
    obj.rotation_euler = rotation
    obj.data.materials.append(mat)
    return obj


def sphere(name, parent, radius, at, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=radius, location=(0.0, 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.parent = parent
    obj.location = at
    obj.data.materials.append(mat)
    return obj


def build(friend):
    global MATS
    MATS = {
        "main": material(f"{friend['name']} Paper", friend["main"]),
        "shade": material(f"{friend['name']} Crease", friend["shade"]),
        "belly": material(f"{friend['name']} Belly", friend["belly"]),
        "ink": material(f"{friend['name']} Ink", friend["ink"], 0.8),
        "accent": material(f"{friend['name']} Accent", friend["accent"]),
    }
    root = joint("FoldverseFriend", None)
    body = joint("Body", root, 0.0, 0.46, 0.0)
    card("Chest", body, (0.36, 0.28, 0.42), (0.0, 0.0, 0.1), "main", "shade")
    card("Belly", body, (0.22, 0.06, 0.3), (0.0, 0.15, 0.02), "belly", "belly")
    card("Hips", body, (0.3, 0.24, 0.16), (0.0, 0.0, -0.19), "shade", "shade")

    head = joint("Head", body, 0.0, 0.32, 0.0)
    card("Face", head, (0.3, 0.28, 0.28), (0.0, 0.0, 0.02), "main", "shade")
    card("Muzzle", head, (0.16, 0.12, 0.12), (0.0, 0.17, -0.06), "belly", "belly")
    for s in (-1, 1):
        sphere("EyeL" if s < 0 else "EyeR", head, 0.028, (s * 0.075, 0.145, 0.04), MATS["ink"])

    tail = joint("Tail", body, 0.0, -0.08, -0.16)
    arm_l = joint("ArmL", body, -0.2, 0.16, 0.0)
    arm_r = joint("ArmR", body, 0.2, 0.16, 0.0)
    leg_l = joint("LegL", root, -0.1, 0.26, 0.0)
    leg_r = joint("LegR", root, 0.1, 0.26, 0.0)
    card("ArmLPaw", arm_l, (0.1, 0.12, 0.3), (0.0, 0.0, -0.2), "shade", "shade")
    card("ArmRPaw", arm_r, (0.1, 0.12, 0.3), (0.0, 0.0, -0.2), "shade", "shade")
    card("LegLPaw", leg_l, (0.12, 0.16, 0.26), (0.0, 0.0, -0.13), "shade", "shade")
    card("LegRPaw", leg_r, (0.12, 0.16, 0.26), (0.0, 0.0, -0.13), "shade", "shade")

    animal = friend["animal"]
    if animal == "fox":
        for s in (-1, 1):
            fold("EarL" if s < 0 else "EarR", head, 0.09, 0.22, (s * 0.1, 0.0, 0.19), MATS["main"], (0.0, s * -0.18, 0.0))
        card("Brush", tail, (0.16, 0.16, 0.5), (0.0, -0.1, 0.12), "shade", "shade", (0.5, 0.0, 0.0))
        card("Tip", tail, (0.12, 0.12, 0.14), (0.0, -0.24, 0.36), "belly", "belly")
    elif animal == "penguin":
        card("Bib", body, (0.26, 0.05, 0.4), (0.0, 0.15, 0.12), "belly", "belly")
        for s, arm in ((-1, arm_l), (1, arm_r)):
            card("Flipper", arm, (0.06, 0.2, 0.3), (s * 0.02, 0.0, -0.16), "main", "shade")
        fold("Beak", head, 0.06, 0.14, (0.0, 0.2, -0.05), MATS["accent"], (0.0, 0.0, math.pi / 2))
        for s, leg in ((-1, leg_l), (1, leg_r)):
            card("WebFoot", leg, (0.16, 0.22, 0.05), (s * 0.02, 0.05, -0.3), "accent", "accent")
    elif animal == "crane":
        card("Neck", body, (0.1, 0.1, 0.3), (0.0, 0.02, 0.42), "main", "shade")
        card("Crown", head, (0.1, 0.1, 0.06), (0.0, 0.0, 0.16), "accent", "accent")
        fold("BeakLong", head, 0.035, 0.26, (0.0, 0.2, 0.0), MATS["accent"], (0.0, 0.0, math.pi / 2))
        for s, arm in ((-1, arm_l), (1, arm_r)):
            card("Wing", arm, (0.06, 0.24, 0.34), (s * 0.02, 0.02, -0.16), "ink", "ink")
        for s, leg in ((-1, leg_l), (1, leg_r)):
            card("Stilt", leg, (0.04, 0.04, 0.34), (s * 0.02, 0.0, -0.14), "accent", "accent")
    elif animal == "rabbit":
        for s in (-1, 1):
            card("EarL" if s < 0 else "EarR", head, (0.07, 0.06, 0.3), (s * 0.09, 0.0, 0.26), "main", "shade", (0.0, s * 0.16, 0.0))
            card("InnerEarL" if s < 0 else "InnerEarR", head, (0.035, 0.03, 0.22), (s * 0.09, 0.02, 0.26), "accent", "accent", (0.0, s * 0.16, 0.0))
        sphere("Puff", tail, 0.1, (0.0, -0.1, 0.06), MATS["belly"])
    elif animal == "bear":
        for s in (-1, 1):
            sphere("EarL" if s < 0 else "EarR", head, 0.07, (s * 0.12, 0.0, 0.18), MATS["shade"])
        card("Snout", head, (0.15, 0.1, 0.11), (0.0, 0.17, -0.06), "belly", "belly")
        card("Shoulder", body, (0.44, 0.28, 0.14), (0.0, 0.0, 0.24), "shade", "shade")

    return dict(root=root, body=body, head=head, armL=arm_l, armR=arm_r, legL=leg_l, legR=leg_r, tail=tail)


def clip(friend, rig, name, frames):
    """One action of node keyframes on the friend's empty joints."""
    action = bpy.data.actions.new(f"{friend['name']} {name}")
    if hasattr(action, "use_fake_user"):
        action.use_fake_user = True
    if rig["root"].animation_data is None:
        rig["root"].animation_data_create()
    rig["root"].animation_data.action = action
    for joint_name in JOINTS:
        obj = rig[joint_name[0].lower() + joint_name[1:]]
        obj.rotation_mode = "XYZ"
        for t, frame in frames:
            sub = frame.get(joint_name)
            if sub is None:
                continue
            obj.rotation_euler = (math.radians(sub[0]), math.radians(sub[1]), math.radians(sub[2]))
            obj.keyframe_insert("rotation_euler", frame=round(t * 24) + 1)
    body = rig["body"]
    for t, frame in frames:
        offset = frame.get("at")
        if offset is None:
            continue
        body.location = (body.location[0], body.location[1], body.location[2])
        body.keyframe_insert("location", frame=round(t * 24) + 1)
    return action


def main():
    if bpy.context.object and bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    os.makedirs(OUT, exist_ok=True)
    for friend in FRIENDS:
        for action in list(bpy.data.actions):
            bpy.data.actions.remove(action)
        rig = build(friend)
        clip(friend, rig, "idle", [
            (0.0, {}),
            (0.6, {"Body": (1.5, 0.0, 0.0), "Head": (-2.0, 0.0, 0.0), "Tail": (0.0, 6.0, 0.0)}),
            (1.2, {"Head": (1.0, 0.0, 3.0), "Tail": (0.0, -4.0, 0.0)}),
            (1.8, {"Body": (1.0, 0.0, 0.0), "Tail": (0.0, 5.0, 0.0)}),
            (2.4, {}),
        ])
        clip(friend, rig, "move", [
            (0.0, {}),
            (0.225, {"LegL": (-26.0, 0.0, 0.0), "LegR": (24.0, 0.0, 0.0), "ArmL": (18.0, 0.0, -8.0), "ArmR": (-18.0, 0.0, 8.0)}),
            (0.45, {}),
            (0.675, {"LegL": (24.0, 0.0, 0.0), "LegR": (-26.0, 0.0, 0.0), "ArmL": (-18.0, 0.0, -8.0), "ArmR": (18.0, 0.0, 8.0)}),
            (0.9, {}),
        ])
        clip(friend, rig, "swing", [
            (0.0, {}),
            (0.16, {"Body": (0.0, -16.0, 0.0), "ArmR": (-20.0, 0.0, -46.0), "Tail": (0.0, -18.0, 0.0)}),
            (0.34, {"Body": (3.0, 18.0, 0.0), "ArmR": (10.0, 0.0, 64.0), "Tail": (0.0, 20.0, 0.0)}),
            (0.55, {"Body": (2.0, 26.0, 0.0), "ArmR": (6.0, 0.0, 78.0)}),
            (0.95, {}),
        ])
        clip(friend, rig, "celebrate", [
            (0.0, {}),
            (0.3, {"Body": (-6.0, 0.0, 0.0), "ArmL": (10.0, 0.0, 120.0), "ArmR": (10.0, 0.0, -120.0)}),
            (0.6, {"Body": (0.0, 360.0, 0.0), "Head": (0.0, 24.0, 0.0)}),
            (0.95, {"Body": (-4.0, 720.0, 0.0)}),
            (1.3, {"Body": (0.0, 720.0, 0.0)}),
            (1.8, {"Body": (0.0, 720.0, 0.0)}),
        ])
        out = os.path.normpath(os.path.join(OUT, f"{friend['slug']}.glb"))
        bpy.ops.export_scene.gltf(
            filepath=out,
            export_format="GLB",
            export_animations=True,
            export_animation_mode="ACTIONS",
            use_selection=False,
            export_apply=True,
            export_yup=True,
        )
        print(f"wrote {out}")


if __name__ == "__main__":
    main()
