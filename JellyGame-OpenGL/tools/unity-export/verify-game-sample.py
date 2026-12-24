import argparse
import hashlib
import json
import math
import re
from pathlib import Path


def verify(content, unity_project):
    scene = json.loads((content / "scenes/game-sample.scene.json").read_text(encoding="utf-8"))
    manifest = json.loads((content / "assets/game-sample.assets.json").read_text(encoding="utf-8"))
    assert scene["scenePath"] == "Assets/Scenes/Game.unity"
    assert scene["sceneGuid"] == manifest["sceneGuid"]
    assert scene["schemaVersion"] == manifest["schemaVersion"] == 1
    scene_meta = (unity_project / (scene["scenePath"] + ".meta")).read_text(encoding="utf-8-sig")
    assert re.search(rf'^guid: {scene["sceneGuid"]}$', scene_meta, re.MULTILINE)

    nodes = {node["id"]: node for node in scene["nodes"]}
    assets = {asset["id"]: asset for asset in manifest["assets"]}
    assert len(nodes) == len(scene["nodes"])
    assert len(assets) == len(manifest["assets"])
    assert len({scene["playerId"], scene["floorId"], scene["camera"]["nodeId"]}) == 3

    player = nodes[scene["playerId"]]
    assert player["prefabAssetPath"] == "Assets/heart bear animation Walk_Unity.prefab"
    for axis, expected in zip("xyz", (-104.8, -18.4, 52.7)):
        assert math.isclose(player["localPosition"][axis], expected, abs_tol=0.0001)
    assert all(math.isclose(player["localScale"][axis], 2) for axis in "xyz")

    camera = scene["camera"]
    assert nodes[camera["nodeId"]]["tag"] == "MainCamera"
    assert camera["orthographic"] and math.isclose(camera["orthographicSize"], 9)
    assert math.isclose(camera["nearClipPlane"], 0.01, abs_tol=0.0001)
    assert math.isclose(camera["farClipPlane"], 1000)
    assert camera["cullingMask"] == 503

    def is_under(node, root_id):
        while node["id"] != root_id and node["parentId"]:
            node = nodes[node["parentId"]]
        return node["id"] == root_id

    assert nodes[scene["floorId"]]["name"] == "cookie_high.109"
    assert any(
        is_under(node, scene["playerId"]) and any(r["type"] == "SkinnedMeshRenderer" for r in node["renderers"])
        for node in nodes.values()
    )
    floor = nodes[scene["floorId"]]
    assert any(renderer["type"] == "MeshRenderer" for renderer in floor["renderers"])

    for node in nodes.values():
        assert not node["parentId"] or node["parentId"] in nodes
        parent_is_active = not node["parentId"] or nodes[node["parentId"]]["activeInHierarchy"]
        assert node["activeInHierarchy"] == (node["activeSelf"] and parent_is_active)
        for renderer in node["renderers"]:
            assert assets[renderer["meshId"]]["type"] == "Mesh"
            for material_id in renderer["materialIds"]:
                assert not material_id or assets[material_id]["type"] == "Material"
            assert not renderer["rootBoneId"] or renderer["rootBoneId"] in nodes
            assert all(not bone_id or bone_id in nodes for bone_id in renderer["boneIds"])

    assert any(asset["type"] == "Material" and asset["textures"] for asset in assets.values())
    for asset in assets.values():
        assert re.fullmatch(r"[0-9a-f]{32}", asset["guid"])
        assert re.fullmatch(r"-?\d+", asset["localFileId"])
        assert asset["id"] == f'{asset["guid"]}:{asset["localFileId"]}'
        if asset["shaderId"]:
            assert assets[asset["shaderId"]]["type"] == "Shader"
        for texture in asset["textures"]:
            assert assets[texture["textureId"]]["type"].startswith("Texture")
        if asset["path"].startswith("Assets/"):
            original = unity_project / asset["path"]
            assert hashlib.sha256(original.read_bytes()).hexdigest() == asset["sha256"], original
            meta = original.with_name(original.name + ".meta").read_text(encoding="utf-8-sig")
            assert re.search(rf'^guid: {asset["guid"]}$', meta, re.MULTILINE), original

    print(f"Verified {len(nodes)} scene nodes and {len(assets)} assets")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Verify the Game scene sample against the Unity project.")
    parser.add_argument("content", type=Path, help="Directory containing scenes/ and assets/")
    parser.add_argument("unity_project", type=Path)
    args = parser.parse_args()
    verify(args.content, args.unity_project)
