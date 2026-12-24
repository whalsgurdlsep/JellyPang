"""Compare the native and Node single-player traces, keeping host and offline clocks separate."""
import argparse
from collections import Counter, defaultdict
from itertools import zip_longest
import json
from pathlib import Path


def compare(native, wasm):
    sample = json.loads((Path(__file__).resolve().parents[1] / 'fixtures/core/protocol.json').read_text())
    seconds = sample['config']['fixedSeconds']
    reports = {}
    previous = {}
    counts = defaultdict(Counter)
    for a, b in zip_longest(native, wasm):
        if not a or not b:
            raise ValueError('Traces have different lengths')
        frames = [json.loads(a), json.loads(b)]
        name, tick = frames[0]['matchId'], frames[0]['tick']
        info = reports.setdefault(name, dict(frames=0, first={}, contacts={}, transitions={}))
        if any(f['matchId'] != name or f['tick'] != info['frames'] for f in frames):
            raise ValueError('Mismatched timeline')
        info['frames'] += 1
        for key in ('players', 'result', 'elapsedMs', 'bodies', 'rotors', 'hidden', 'pudding'):
            if frames[0].get(key) != frames[1].get(key):
                info['first'].setdefault(key, tick)
        poses = [{j['id']: j for j in f['jellies']} for f in frames]
        for key in poses[0].keys() | poses[1].keys():
            if poses[0].get(key) != poses[1].get(key):
                info['first'].setdefault(key, tick)
        events = [[(e['kind'], e['value']) for e in f['events']] for f in frames]
        for i, items in enumerate(events):
            counts[name, i].update(kind for kind, _ in items if kind.startswith('Chocolate'))
            for kind, value in items:
                if kind in ('Jump', 'JellyAbsorbed', 'FailureAnimationStarted', 'FailureResult'):
                    info['transitions'].setdefault(('native', 'wasm')[i], []).append([tick, kind, value])
        # A missing contact shifts subsequent event IDs. Compare gameplay order independently.
        gameplay = [[(e['kind'], e['value'], e['playerId'], e['tick']) for e in f['events']
                     if not e['kind'].startswith('Chocolate')] for f in frames]
        if gameplay[0] != gameplay[1]:
            info['first'].setdefault('otherEvents', tick)
        left, right = map(Counter, events)
        for kind, value in (left - right) | (right - left):
            if not kind.startswith('Chocolate') or info['contacts']:
                continue
            contact = info['contacts']
            contact.update(kind=kind, value=value, tick=tick, native=events[0], wasm=events[1])
            for i, label in enumerate(('native', 'wasm')):
                key = 'spawn-' + str(value)
                if key not in poses[i] or name not in previous or key not in previous[name][i]:
                    continue
                now = poses[i][key]['position']
                prior = previous[name][i][key]['position']
                contact[label + 'Position'] = now
                contact[label + 'MeanVelocity'] = [(x - y) / seconds for x, y in zip(now, prior)]
        previous[name] = poses
    for name, report in reports.items():
        report['counts'] = [counts[name, i] for i in range(2)]
    return reports


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('native', type=Path)
    parser.add_argument('wasm', type=Path)
    args = parser.parse_args()
    with args.native.open() as left, args.wasm.open() as right:
        results = compare(left, right)
    print(json.dumps(results, indent=2, sort_keys=True))
    expected = {'classic-1': 7501, 'single': 7578}
    if {name: report['frames'] for name, report in results.items()} != expected:
        raise SystemExit('Incomplete trace')
    if any({'players', 'result', 'elapsedMs', 'otherEvents'} & r['first'].keys() for r in results.values()):
        raise SystemExit('Gameplay divergence')
