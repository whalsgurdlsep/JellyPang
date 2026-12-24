"""Run the Windows OpenGL paint regression with a display, exported content and Pillow."""

import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image


def capture(command, content, directory, recording, name, owner=None, tint=None):
    # Hold the players, camera and HUD fixed. Only the jelly ownership changes.
    for jelly in recording['snapshots'][0]['jellies']:
        if owner:
            jelly.update(ownerId=owner, tint=tint)
        else:
            jelly.pop('ownerId', None)
            jelly.pop('tint', None)
    path = directory / (name + '.json')
    path.write_text(json.dumps(recording), encoding='utf-8')
    subprocess.run([*command, '--stage4-play', content, '--snapshots', path.name,
                    '--capture', name + '.png', '--trace', name + '.csv'],
                   cwd=directory, check=True, timeout=90)


def check_repaint(directory, suffix, minimum):
    with Image.open(directory / ('me' + suffix)) as red, Image.open(directory / ('other' + suffix)) as blue, \
            Image.open(directory / ('neutral' + suffix)) as neutral:
        if red.size != blue.size or red.size != neutral.size:
            raise AssertionError('Capture size changed')
        # Compare channel dominance, allowing for lighting, bloom and different GPUs.
        samples = [unclaimed for (r, _, b), (new_r, _, new_b), unclaimed in
                   zip(red.convert('RGB').getdata(), blue.convert('RGB').getdata(),
                       neutral.convert('RGB').getdata()) if r > b + 40 and new_b > new_r + 40]
        if len(samples) < minimum:
            raise AssertionError(f'{suffix} only {len(samples)} pixels changed from red to blue')
        neutral_count = sum(min(rgb) > 100 and max(rgb) - min(rgb) < 20 for rgb in samples)
        if neutral_count < len(samples) * 0.8:
            raise AssertionError(f'{suffix} unclaimed jellies kept their original material')
        print(f'{suffix} {len(samples)} pixels changed from red to blue, {neutral_count} initially neutral')


def check_markers(directory):
    # Locate actual marker samples using their two known owners. Avoid hard-coded map coordinates.
    def pixels(name):
        with Image.open(directory / (name + '.minimap.png')) as image:
            return list(image.convert('RGB').getdata())

    white, red, blue, turned = map(pixels, ('neutral', 'me', 'other', 'turn'))
    markers = [i for i, (a, b) in enumerate(zip(red, blue))
               if max(abs(x - y) for x, y in zip(a, (239, 68, 68))) <= 2 and
               max(abs(x - y) for x, y in zip(b, (59, 130, 246))) <= 2]
    if len(markers) < 5 or any(min(white[i]) < 252 for i in markers):
        raise AssertionError('Unclaimed or painted minimap markers lost their color')
    if any(turned[i] != blue[i] for i in markers):
        raise AssertionError('Turning the player moved the paint markers')
    changes = sum(max(abs(x - y) for x, y in zip(a, b)) > 30 for a, b in zip(blue, turned))
    if changes < 5:
        raise AssertionError('Minimap arrow did not turn')
    print(f'{len(markers)} owner-color samples, {changes} changed pixels after turning')


def check_visible_arrow(command, content, directory, recording, local):
    # The spawn point is at the edge of the circular mask while the camera is settling.
    # Keep the arrow inside the mask and check the actual 1280x720 composite as well.
    local['position'] = [-60, -18.4, -22]
    for name, rotation in [('facing', [0, 0, 0, 1]), ('turned', [0, 2 ** -0.5, 0, 2 ** -0.5])]:
        local['rotation'] = rotation
        capture(command, content, directory, recording, name, 'other', [59, 130, 246])
    with Image.open(directory / 'facing.png') as a, Image.open(directory / 'turned.png') as b:
        if a.size != (1280, 720) or a.size != b.size:
            raise AssertionError('Unexpected composite size')
        region = (1024, 120, 1240, 350)
        pixels = [image.crop(region).convert('RGB').getdata() for image in (a, b)]
        changes = sum(max(abs(x - y) for x, y in zip(p, q)) > 30 for p, q in zip(*pixels))
        if changes < 5:
            raise AssertionError('Arrow rotation was not visible inside the minimap mask')
        print(f'{changes} changed pixels inside the visible map after turning')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('binary', type=Path)
    parser.add_argument('content', type=Path)
    parser.add_argument('--wine', help='Wine executable when running the Windows build on Linux')
    args = parser.parse_args()
    command = [args.wine] if args.wine else []
    command.append(str(args.binary.resolve()))
    source = Path(__file__).parent / 'fixtures/core/playback.json'
    recording = json.loads(source.read_text(encoding='utf-8'))
    recording['snapshots'] = recording['snapshots'][:1]
    snapshot = recording['snapshots'][0]
    snapshot['mode'] = 'color_paint'
    # Keep the two authored jellies in the main view. Spread spawned jellies
    # outside it so that the small minimap has several independent samples.
    jellies = snapshot['jellies']
    for index in range(12):
        jellies.append(dict(jellies[0], id=f'paint-{index}', visualTemplate=0,
                            position=[-75 + 10 * (index % 4), 10, -45 + 10 * (index // 4)]))
    with TemporaryDirectory() as temporary:
        directory = Path(temporary)
        content = os.path.relpath(args.content, directory) if args.wine else str(args.content.resolve())
        capture(command, content, directory, recording, 'neutral')
        capture(command, content, directory, recording, 'me', 'me', [239, 68, 68])
        capture(command, content, directory, recording, 'other', 'other', [59, 130, 246])
        local = next(player for player in snapshot['players'] if player['id'] == recording['localPlayerId'])
        local['rotation'] = [0, 2 ** -0.5, 0, 2 ** -0.5]
        capture(command, content, directory, recording, 'turn', 'other', [59, 130, 246])
        check_markers(directory)
        check_repaint(directory, '.png', 1000)
        check_repaint(directory, '.minimap.png', 5)
        check_visible_arrow(command, content, directory, recording, local)


if __name__ == '__main__':
    main()
