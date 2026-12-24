"""Exercise the headless protocol over real stdin/stdout pipes, without a running server."""

import io
import struct
import subprocess
import sys
import time
import unittest

import HeadlessProcessTest as ipc


def messages(data):
    stream = io.BytesIO(data)
    while stream.tell() != len(data):
        yield ipc.receive(stream)


def control(kind, **fields):
    return ipc.frame({**ipc.identity, 'type': kind, **fields})


def input_packet(sequence, **fields):
    return ipc.frame({**ipc.recording['inputs'][0], **ipc.identity, 'sequence': sequence, **fields})


class HeadlessIpcTest(ipc.Parent):
    def test_scheduled_start(self):
        process = self.launch()
        players = [dict(id='p1', name='파랑'), dict(id='p2', name='빨강')]
        init = ipc.frame(dict(ipc.setup, participants=players))
        split = init.index('파'.encode()) + 1
        # Split the header, a UTF-8 code point, and the final byte across writes.
        for section in (init[:1], init[1:3], init[3:split], init[split:-1], init[-1:]):
            process.stdin.write(section)
            process.stdin.flush()
            time.sleep(0.01)
        ready = dict(ipc.identity, type='host_ready')
        self.assertEqual(ipc.receive(process.stdout), ready)
        begin = time.monotonic()
        process.stdin.write(control('match_start', hostGeneration=3) +
                            control('match_start', serverTimeMs=5000, startAtMs=5350) +
                            input_packet(500) + control('match_start') + init)
        process.stdin.flush()
        self.assertEqual(ipc.receive(process.stdout), ready)
        initial = ipc.receive(process.stdout)
        self.assertGreaterEqual(time.monotonic() - begin, 0.34)
        self.assertEqual((initial['type'], initial['tick']), ('world_snapshot', 0))
        self.assertEqual([p['name'] for p in initial['players']], ['파랑', '빨강'])
        self.assertTrue(all(p['lastSequence'] == 0 for p in initial['players']))
        process.stdin.write(input_packet(1) + input_packet(1, jumpId=2) +
                            input_packet(200, senderId='outsider') + control('match_abort', matchId='old'))
        process.stdin.flush()
        outputs = [initial]
        while outputs[-1].get('tick', 0) < 5 or outputs[-1]['type'] != 'world_snapshot':
            outputs.append(ipc.receive(process.stdout))
        self.assertEqual(outputs[-1]['players'][0]['lastJumpId'], 1)
        # A new movement sample can repeat the old jump without generating another jump.
        process.stdin.write(input_packet(2, moveX=0) + input_packet(999, hostGeneration=3) +
                            input_packet(998, matchId='previous') + control('match_start')[:3])
        process.stdin.flush()
        outputs.extend(messages(process.stdout.read()))
        self.assertEqual(process.wait(timeout=5), 0)
        self.assertIn(b'peakQueue=', process.stderr.read())
        for output in outputs:
            self.assertEqual({name: output[name] for name in ipc.identity}, ipc.identity)
        snapshots = [m for m in outputs if m['type'] == 'world_snapshot']
        ticks = [m['tick'] for m in snapshots]
        self.assertEqual(ticks, sorted(set(ticks)))
        self.assertEqual(ticks[-1], 50)
        first, second = snapshots[-1]['players']
        self.assertEqual((first['lastSequence'], first['lastJumpId'], second['lastSequence']), (2, 1, 0))
        events = [m for m in outputs if m['type'] == 'game_event']
        self.assertEqual(len({m['eventId'] for m in events}), len(events))
        self.assertEqual([m for m in outputs if m['type'] == 'match_result'],
                         [dict(snapshots[-1]['result'], hostGeneration=4)])

    def test_jump_after_movement_expired(self):
        process = self.launch()
        config = dict(ipc.setup['config'], limitSeconds=2)
        process.stdin.write(ipc.frame(dict(ipc.setup, config=config)))
        process.stdin.flush()
        self.assertEqual(ipc.receive(process.stdout)['type'], 'host_ready')
        # Both players spawn in the air. A jump ID is consumed even before landing.
        process.stdin.write(control('match_start', serverTimeMs=1001, startAtMs=1000) +
                            input_packet(1, moveX=0) + input_packet(1, moveX=0, senderId='p2'))
        process.stdin.flush()
        # The spawn bump at 1 s lifts both players. Send the second jump after they land.
        bumped = set()
        while True:
            state = ipc.receive(process.stdout)
            if state.get('kind') == 'PlayerBump':
                bumped.add(state['playerId'])
            if state['type'] == 'world_snapshot' and state['tick'] >= 85:
                break
        self.assertEqual(bumped, {'p1', 'p2'})
        self.assertEqual([p['lastJumpId'] for p in state['players']], [1, 1])
        # After landing and the 300 ms expiry only the new jump ID may trigger a jump.
        process.stdin.write(input_packet(2, moveX=0) + input_packet(2, moveX=0, senderId='p2', jumpId=2))
        process.stdin.flush()
        rest = list(messages(process.stdout.read()))
        self.assertEqual(process.wait(timeout=5), 0)
        self.assertEqual([m['playerId'] for m in rest if m.get('kind') == 'Jump'], ['p2'])
        final = next(m for m in reversed(rest) if m['type'] == 'world_snapshot')
        self.assertEqual([(p['lastSequence'], p['lastJumpId']) for p in final['players']], [(2, 1), (2, 2)])

    def test_abort_before_start(self):
        process = self.launch()
        self.ready(process)
        abort = control('match_abort')
        process.stdin.write(control('match_start', serverTimeMs=10, startAtMs=1010) +
                            input_packet(1) + abort + abort + control('match_start'))
        process.stdin.flush()
        self.assertEqual(list(messages(process.stdout.read())),
                         [dict(ipc.identity, type='host_stopped', reason='aborted', tick=0)])
        self.assertEqual(process.wait(timeout=5), 7)

    def test_setup_errors(self):
        for change in (dict(participants=[]), dict(participants=ipc.setup['participants'][:1]),
                       dict(config=dict(ipc.setup['config'], seed=-1)),
                       dict(config=dict(ipc.setup['config'], targetLevel=0)),
                       dict(config=dict(ipc.setup['config'], matchId='different')),
                       dict(config=dict(ipc.setup['config'], mode='unknown'))):
            with self.subTest(change=change):
                result = subprocess.run([ipc.binary, '--live', ipc.content],
                                        input=ipc.frame(dict(ipc.setup, **change)),
                                        capture_output=True, timeout=10)
                self.assertEqual(result.returncode, 3)
                self.assertEqual(list(messages(result.stdout)), [dict(ipc.identity, type='host_failed',
                                 reason='invalid_request', exitCode=3)])
                self.assertTrue(result.stderr)

    def test_bad_stream(self):
        for packet, code in [(struct.pack('>I', 0), 3), (struct.pack('>I', 65537), 3),
                             (b'\x00\x00\x00\x02{]', 3), (b'\x00\x00\x00', 6),
                             (ipc.frame(ipc.setup)[:-1], 6)]:
            with self.subTest(packet=packet[:4]):
                result = subprocess.run([ipc.binary, '--live', ipc.content], input=packet,
                                        capture_output=True, timeout=10)
                self.assertEqual((result.returncode, result.stdout), (code, b''))
                self.assertTrue(result.stderr)

    def test_bad_clock_or_conflicting_init(self):
        for request in (control('match_start', startAtMs=10),
                        control('match_start', serverTimeMs=1, startAtMs=60002),
                        ipc.frame(dict(ipc.setup, participants=list(reversed(ipc.setup['participants']))))):
            process = self.launch()
            self.ready(process)
            process.stdin.write(request)
            process.stdin.flush()
            self.assertEqual(process.stdout.read(), b'')
            self.assertEqual(process.wait(timeout=5), 3)


if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0]])
