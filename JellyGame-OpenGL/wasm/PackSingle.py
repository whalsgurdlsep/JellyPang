"""Build the web developer kit from the verified WASM trial without test executables."""
import argparse
import hashlib
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

source = Path(__file__).resolve().parent


def checksum(data, name):
    return f'{hashlib.sha256(data).hexdigest()}  {name}\n'


def pack(trial, output):
    manifest = 'content-manifest.txt'
    assets = (source.parent / 'tests/fixtures/core' / manifest).read_text().splitlines()
    if (trial / manifest).read_text().splitlines() != assets:
        raise ValueError('Content manifest differs from the fixtures')
    files = {name: (source / 'web' / name).read_bytes() for name in ('README.md', 'JellyPang-Single.patch')}
    for name in ('SingleClient.mjs', 'SingleWorker.mjs', 'JellyCore.mjs'):
        if (trial / name).read_bytes() != (source / name).read_bytes():
            raise ValueError(f'Rebuild the trial before packaging {name}')
    runtime = ('SingleClient.mjs', 'SingleWorker.mjs', 'JellyCore.mjs', 'JellyGameWasm.mjs',
               'JellyGameWasm.wasm', manifest)
    for name in [*runtime, *('content/' + asset for asset in assets)]:
        files['public/wasm-single/' + name] = (trial / name).read_bytes()
    files['SHA256SUMS'] = ''.join(checksum(data, name) for name, data in sorted(files.items())).encode()
    output.mkdir(parents=True, exist_ok=True)
    archive = output / 'JellyGame-Web-Single-WASM-Stage10.zip'
    with ZipFile(archive, 'w') as bundle:
        for name, data in sorted(files.items()):
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            bundle.writestr(entry, data, compress_type=ZIP_DEFLATED)
    digest = checksum(archive.read_bytes(), archive.name)
    archive.with_suffix('.zip.sha256').write_bytes(digest.encode())
    print(digest, end='')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trial', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    pack(args.trial, args.output)
