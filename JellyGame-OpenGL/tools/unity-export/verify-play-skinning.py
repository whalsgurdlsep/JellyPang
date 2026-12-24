import argparse
import json
import math
import struct
from pathlib import Path


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def mesh_size(path):
    with path.open("rb") as mesh:
        magic, vertices = struct.unpack("<4sI", mesh.read(8))
        assert magic == b"JGM1" and vertices > 0, path
        points = list(struct.iter_unpack("<3f", mesh.read(vertices * 12)))
    return tuple(max(axis) - min(axis) for axis in zip(*points))


def verify(root):
    scene = read_json(root / "play.json")
    assets = {asset["id"]: asset for asset in read_json(root / "map-assets.json")["assets"]}
    fixtures = {"Sphere001": 5, "Cylinder001": 4}
    counts = dict.fromkeys(fixtures, 0)
    errors = []
    for world in scene["world"]:
        draw = world["draw"]
        name = draw["name"]
        if name not in fixtures:
            continue
        counts[name] += 1
        source = mesh_size(root / assets[draw["meshId"]]["dataFile"])
        baked = mesh_size(root / draw["meshFile"])
        ratio = math.hypot(*baked) / math.hypot(*source)
        # These Game.unity instances have a rest pose close to their imported size.
        # Their scene scale must remain exclusively in localToWorld.
        if not 0.85 <= ratio <= 1.15:
            errors.append(f"{name} {draw['id']}: baked size is {ratio:.2f}x the original")
    assert counts == fixtures, counts
    assert not errors, "\n" + "\n".join(errors)
    print("Verified local-space poses of five Sphere001 candies and four Cylinder001 puddings.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("export_root", type=Path)
    verify(parser.parse_args().export_root)
