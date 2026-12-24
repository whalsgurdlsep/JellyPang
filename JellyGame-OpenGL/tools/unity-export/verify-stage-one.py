import argparse
import csv
import hashlib
import json
import math
from pathlib import Path


known_unresolved = {
    "Assets/Animation/EnemyBear/BearJellyAnimController.controller "
    "171fb6ae3c0a14246bb4b1e55e98f5e0:-4980449903516519919 m_Motion: missing serialized target",
    "Assets/Animation/Pudding/PuddingAnimController.controller "
    "5b78812ea8d9de5459a3ba2ae7dbdf2f:-4980449903516519919 m_Motion: missing serialized target",
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    with path.open("rb") as stream:
        sha256 = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            sha256.update(block)
    return sha256.hexdigest()


def verify(root):
    manifest = read_json(root / "assets.json")
    unexpected = set(manifest["unresolved"]) - known_unresolved
    assert not unexpected, unexpected
    catalog = manifest["assets"]
    assets = {asset["id"]: asset for asset in catalog}
    assert len(assets) == len(catalog)
    hashes = {}
    for asset in catalog:
        for field in ("dataFile", "originalFile", "metadataFile"):
            if asset[field]:
                assert (root / asset[field]).is_file(), (asset["id"], asset["path"], field)
        original = asset["originalFile"]
        if original:
            if original not in hashes:
                hashes[original] = digest(root / original)
            assert hashes[original] == asset["sha256"]

    for name in ("Main", "Game"):
        scene = read_json(root / f"{name}.scene.json")
        objects = {node["id"] for node in scene["nodes"]}
        objects.update(component["id"] for node in scene["nodes"] for component in node["components"])
        objects.update(scene["prefabInstanceIds"])
        assert len(scene["nodes"]) > 30
        assert any(not node["activeInHierarchy"] for node in scene["nodes"])
        kinds = {item["type"] for node in scene["nodes"] for item in node["components"]}
        assert {"UnityEngine.Canvas", "UnityEngine.AudioSource"} <= kinds
        if name == "Game":
            assert {"UnityEngine.MeshCollider", "UnityEngine.SkinnedMeshRenderer", "UnityEngine.Animator",
                    "UnityEngine.Cloth", "TMPro.TextMeshProUGUI"} <= kinds
            assert any(node["prefabSources"] and node["prefabRootId"] for node in scene["nodes"])
            assert any(node["overrides"] for node in scene["nodes"])
            assert scene["navigation"]["indices"]
        for node in scene["nodes"]:
            assert not node["parentId"] or node["parentId"] in objects
            assert set(node["prefabSources"]) <= assets.keys(), (scene["path"], node["id"], node["name"])
            assert not node["prefabRootId"] or node["prefabRootId"] in objects
            for change in node["overrides"]:
                assert not change["targetId"] or change["targetId"] in assets
                assert not change["referenceId"] or change["referenceId"] in assets or change["referenceId"] in objects
            for component in node["components"]:
                for prop in component["properties"]:
                    if prop["referenceId"]:
                        assert prop["referenceId"] in objects or prop["referenceId"] in assets, (
                            scene["path"], node["id"], component["type"], prop["path"], prop["referenceId"])
        print(f"{name}: {len(scene['nodes'])} nodes, "
              f"{sum(len(node['components']) for node in scene['nodes'])} components")

    sample = read_json(root / "sample.json")
    assert {"player", "floor"} <= {mesh["role"] for mesh in sample["draws"]}
    glyphs = sample["glyphs"]
    assert glyphs["text"] == "".join(quad["character"] for quad in glyphs["quads"])
    assert all(quad["advance"] > 0 for quad in glyphs["quads"])
    assert glyphs["atlasId"] in assets and glyphs["fontId"] in assets
    assert sample["floorHit"]["distance"] > 0
    for draw in sample["draws"]:
        assert (root / draw["meshFile"]).is_file()
        for material in draw["materials"]:
            if material["textureFile"]:
                assert (root / material["textureFile"]).is_file()
    assert (root / glyphs["atlasFile"]).is_file()
    assert {"Mesh", "AnimationClip", "Sprite", "AudioClip", "AudioMixerGroupController"} <= {
        asset["type"] for asset in catalog}
    mixer = {asset["name"]: read_json(root / asset["dataFile"])["mixerId"] for asset in catalog
             if asset["type"] == "AudioMixerGroupController"}
    assert {"Master", "BGM", "SFX"} <= mixer.keys()
    assert len(set(mixer.values())) == 1 and next(iter(mixer.values())) in assets
    clips = [read_json(root / asset["dataFile"]) for asset in catalog if asset["type"] == "AnimationClip"]
    assert any(c["curves"] for c in clips) and any(c["events"] for c in clips)
    print(f"{len(assets)} asset references and the render sample verified")
    print(f"{len(manifest['unresolved'])} known missing Unity motion references, 0 new unresolved references")


def verify_repeat(root, repeated):
    files = sorted(path.relative_to(repeated) for path in repeated.rglob("*") if path.is_file())
    assert files, f"No repeat export at {repeated}"
    for path in files:
        assert digest(root / path) == digest(repeated / path), f"Repeat export differs: {path}"
    print(f"{len(files)} files are byte-identical across two Unity exports")


def verify_trace(root, trace):
    engine = read_json(root / "engine.json")
    order = [
        "PlayerLoop/FixedUpdate/ScriptRunBehaviourFixedUpdate",
        "PlayerLoop/FixedUpdate/PhysicsFixedUpdate",
        "PlayerLoop/Update/ScriptRunBehaviourUpdate",
        "PlayerLoop/PreLateUpdate/ScriptRunBehaviourLateUpdate",
    ]
    positions = [engine["playerLoop"].index(path) for path in order]
    assert positions == sorted(positions)
    assert math.isclose(engine["fixedSeconds"], 0.02, abs_tol=1e-7)
    with trace.open(newline="", encoding="utf-8") as stream:
        frames = list(csv.DictReader(stream))
    running = [event for event in frames if event["frame"] == "1"]
    paused = [event for event in frames if event["frame"] == "2"]
    assert [event["phase"] for event in running] == ["Input"] + [
        "FixedUpdate", "Physics", "PhysicsEvents"] * 2 + ["Update", "LateUpdate", "UI"]
    assert [event["phase"] for event in paused] == ["Input", "Update", "LateUpdate", "UI"]
    assert all(event["gameSeconds"] == running[-1]["gameSeconds"] for event in paused)
    assert float(paused[-1]["uiSeconds"]) > float(running[-1]["uiSeconds"])
    print("Unity phase ordering and the OpenGL normal/paused frame trace verified")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("export_root", type=Path)
    parser.add_argument("--repeat", type=Path)
    parser.add_argument("--trace", type=Path)
    args = parser.parse_args()
    verify(args.export_root)
    if args.repeat:
        verify_repeat(args.export_root, args.repeat)
    if args.trace:
        verify_trace(args.export_root, args.trace)
