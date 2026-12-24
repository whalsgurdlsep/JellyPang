"""Package the checked Stage 8 release for JellyPang or the C++ server."""

import argparse
from hashlib import sha256
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


here = Path(__file__).resolve().parent
root = here.parents[1]
source = root / "build/headless-integration/JellyGameHeadless-Stage8.zip"
handoff = root / "build/server-handoff"
fixtures = root / "tests/fixtures/core"
docs = root / "docs/CPP_공통_게임_코어"
linux = "linux-x86_64/JellyGameHeadless"


def checksums(files):
    return "".join(f"{sha256(data).hexdigest()}  {name}\n" for name, data in sorted(files.items()))


def read_release():
    if checksums({source.name: source.read_bytes()}) != source.with_name("SHA256SUMS").read_text():
        raise ValueError(f"Checksum mismatch for {source.name}")
    with ZipFile(source) as archive:
        files = {item.filename: archive.read(item) for item in archive.infolist() if not item.is_dir()}
    hashes = files.pop("SHA256SUMS").decode().splitlines()
    if sorted(hashes) != sorted(checksums({"./" + name: data for name, data in files.items()}).splitlines()):
        raise ValueError("Stage 8 internal checksums do not match")

    manifest = (fixtures / "content-manifest.txt").read_text(encoding="utf-8").splitlines()
    if len(set(manifest)) != 35 or files["content-manifest.txt"].decode().splitlines() != manifest:
        raise ValueError("The Stage 8 release must match the 35-file map manifest")
    expected = {"content/" + path for path in manifest}
    expected.update({linux, "windows-x64/JellyGameHeadless.exe", "content-manifest.txt", "README.md"})
    expected.update("licenses/" + name + ".txt" for name in ("Jolt", "glm", "nlohmann-json", "recastnavigation"))
    for name in ("core.schema.json", "headless-ipc.schema.json", "headless-replay.json", "protocol.json",
                 "HeadlessIpcTest.py", "HeadlessProcessTest.py", "HeadlessWebRoomTest.cjs"):
        path = (fixtures if name.endswith(".json") else root / "tests") / name
        if files["examples/" + name].decode().splitlines() != path.read_text(encoding="utf-8").splitlines():
            raise ValueError(f"Stage 8 example differs from {path}")
        expected.add("examples/" + name)
    expected.add("examples/replay-output.jsonl")
    expected.update(f"examples/{case}-{direction}.jsonl"
                    for case in ("live", "abort", "rejected") for direction in ("input", "output"))
    if expected != set(files):
        raise ValueError(f"Unexpected or missing release files: {expected ^ set(files)}")
    return files


def read_host_lab():
    path = root / "build/web-handoff/JellyGame-Web-WASM-Host-Lab.zip"
    if checksums({path.name: path.read_bytes()}) != path.with_suffix(".zip.sha256").read_text():
        raise ValueError(f"Checksum mismatch for {path.name}")
    with ZipFile(path) as archive:
        files = {item.filename: archive.read(item) for item in archive.infolist() if not item.is_dir()}
    manifest = files.pop("SHA256SUMS")
    if manifest != checksums(files).encode():
        raise ValueError("WASM host lab internal checksums do not match")
    files["README.md"] = (docs / "웹_전용_방_WASM_호스트_전환_가이드.md").read_bytes()
    files["SHA256SUMS"] = checksums(files).encode()
    return {"wasm-host-lab/" + name: data for name, data in files.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cpp-server", action="store_true", help="Build the JellyGame-OpenGL-Server- kit")
    args = parser.parse_args()
    files = read_release()
    if args.cpp_server:
        target = handoff / "JellyGameServer-Host-Kit-9d95dee.zip"
        guide = docs / "JellyGameServer_서버_개발자_연동_가이드.md"
        files.update(read_host_lab())
    else:
        target = handoff / "JellyPang-Server-Kit-v1.zip"
        guide = docs / "JellyPang_서버_개발자_연동_가이드.md"
        for name in ("IpcSmoke.csproj", "Program.cs"):
            files["examples/IpcSmoke/" + name] = (here / "IpcSmoke" / name).read_bytes()
    files["README.md"] = guide.read_bytes()
    files["SHA256SUMS"] = checksums(files).encode()
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, "w") as archive:
        for name, data in sorted(files.items()):
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = (0o100755 if name == linux else 0o100644) << 16
            archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
    digest = checksums({target.name: target.read_bytes()})
    target.with_suffix(".zip.sha256").write_bytes(digest.encode())
    print(digest, end="")


if __name__ == "__main__":
    main()
