"""Exercise the shipped CLI with a parent process, including partial pipe traffic."""

import io
import json
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path


binary, content, fixtures = sys.argv[1:]
recording = json.loads((Path(fixtures) / 'headless-replay.json').read_text(encoding='utf-8'))
identity = dict(version=1, matchId=recording['config']['matchId'], hostGeneration=4)
setup = dict(identity, type='match_init', config=recording['config'], participants=recording['participants'])


def frame(message):
    body = json.dumps(message, ensure_ascii=False).encode('utf-8')
    return struct.pack('>I', len(body)) + body


def receive(stream):
    header = stream.read(4)
    if len(header) != 4:
        raise EOFError('Missing response header')
    size, = struct.unpack('>I', header)
    if not 0 < size <= 1024 * 1024:
        raise ValueError('Invalid response length')
    return json.loads(stream.read(size))


class Parent(unittest.TestCase):
    def launch(self):
        process = subprocess.Popen([binary, '--live', content], stdin=subprocess.PIPE,
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(self.dispose, process)
        return process

    @staticmethod
    def dispose(process):
        if process.poll() is None:
            process.kill()
        process.wait()
        for stream in (process.stdin, process.stdout, process.stderr):
            stream.close()

    def ready(self, process):
        data = frame(setup)
        process.stdin.write(data[:2])
        process.stdin.flush()
        time.sleep(0.015)
        process.stdin.write(data[2:])
        process.stdin.flush()
        self.assertEqual(receive(process.stdout), dict(identity, type='host_ready'))


class HeadlessProcessTest(Parent):
    def test_live(self):
        process = self.launch()
        self.ready(process)
        command = dict(recording['inputs'][0], hostGeneration=4)
        start = frame(dict(identity, type='match_start'))
        process.stdin.write(frame(dict(command, sequence=90)) + frame(setup))
        process.stdin.flush()
        self.assertEqual(receive(process.stdout), dict(identity, type='host_ready'))
        time.sleep(0.12)
        started = time.monotonic()
        process.stdin.write(start + start + frame(dict(command, hostGeneration=3, sequence=80))
                            + frame(dict(command, matchId='old', sequence=70))
                            + frame(dict(command, senderId='missing')) + frame(dict(command, moveX=8))
                            + frame(dict(command, moveX=None)) + frame(dict(command, jumpPressed=1))
                            + frame(command) * 2 + frame(dict(command, sequence=2)) + start[:3])
        process.stdin.flush()
        # Keep a partial header pending until the match finishes. The clock must still advance.
        snapshots = []
        while True:
            message = receive(process.stdout)
            for field, expected in identity.items():
                self.assertEqual(message[field], expected)
            if message['type'] == 'world_snapshot':
                snapshots.append(message)
            elif message['type'] == 'match_result':
                break
            else:
                self.assertEqual(message['type'], 'game_event')
        self.assertGreaterEqual(time.monotonic() - started, 0.94)
        self.assertEqual(process.wait(timeout=5), 0)
        self.assertEqual(process.stdout.read(), b'')
        self.assertEqual(message['tick'], 50)
        self.assertEqual(message['reason'], 'timeout')
        self.assertEqual(message['standings'][0]['rank'], 1)
        self.assertEqual(snapshots[0]['tick'], 0)
        # The transport adds the generation to the envelope, not the nested core result.
        self.assertEqual(dict(snapshots[-1]['result'], hostGeneration=identity['hostGeneration']), message)
        ticks = [state['tick'] for state in snapshots]
        self.assertEqual(ticks, sorted(set(ticks)))
        self.assertGreaterEqual(len(ticks), 20)
        player = next(p for p in snapshots[-1]['players'] if p['id'] == 'p1')
        self.assertEqual((player['lastSequence'], player['lastJumpId']), (2, 1))
        stats = dict(field.split('=') for field in process.stderr.read().decode().split() if '=' in field)
        self.assertEqual(stats['expired'], '1')
        self.assertEqual(stats['discarded'], '8')

    def test_abort_and_disconnect(self):
        for abort in (True, False):
            with self.subTest(abort=abort):
                process = self.launch()
                self.ready(process)
                process.stdin.write(frame(dict(identity, type='match_start')))
                process.stdin.flush()
                self.assertEqual(receive(process.stdout)['tick'], 0)
                if abort:
                    process.stdin.write(frame(dict(identity, type='match_abort')))
                    process.stdin.flush()
                else:
                    process.stdin.close()
                output = process.stdout.read()
                self.assertNotIn(b'match_result', output)
                self.assertEqual(output.count(b'host_stopped'), int(abort))
                self.assertEqual(process.wait(timeout=5), 7 if abort else 6)

    def test_invalid(self):
        for data, code in [(frame(dict(setup, version=2)), 5),
                           (frame(dict(setup, participants=setup['participants'] * 2)), 3),
                           (frame(dict(setup, config=dict(setup['config'], mapVersion='wrong'))), 5),
                           (frame(dict(setup, config=dict(setup['config'], rulesVersion='old'))), 5)]:
            with self.subTest(code=code):
                check = subprocess.run([binary, '--live', content], input=data, capture_output=True, timeout=10)
                self.assertEqual(check.returncode, code, check.stderr)
                reply = io.BytesIO(check.stdout)
                self.assertEqual(receive(reply), dict(identity, type='host_failed', exitCode=code,
                                 reason='version_mismatch' if code == 5 else 'invalid_request'))
                self.assertEqual(reply.read(), b'')

    def test_replay(self):
        sample = Path(fixtures) / 'headless-replay.json'
        with tempfile.TemporaryDirectory() as empty:
            failed = subprocess.run([binary, '--replay', empty, sample], capture_output=True, timeout=10)
            self.assertEqual(failed.returncode, 4)
            self.assertEqual(failed.stdout, b'')
            # Keep the scene but remove collision meshes. The server must not receive host_ready.
            (Path(empty) / 'play.json').write_bytes((Path(content) / 'play.json').read_bytes())
            failed = subprocess.run([binary, '--live', empty], input=frame(setup), capture_output=True, timeout=10)
            self.assertEqual(failed.returncode, 4)
            self.assertEqual(receive(io.BytesIO(failed.stdout)),
                             dict(identity, type='host_failed', reason='map_error', exitCode=4))
            invalid = Path(empty) / 'invalid.json'
            invalid.write_text(json.dumps(dict(recording, steps=[dict(tick=1, inputIndices=[99])])))
            failed = subprocess.run([binary, '--replay', content, invalid], capture_output=True, timeout=10)
            self.assertEqual(failed.returncode, 3)
            self.assertEqual(failed.stdout, b'')
        run = subprocess.run([binary, '--replay', content, sample], check=True, capture_output=True, timeout=20)
        outputs = [json.loads(line) for line in run.stdout.splitlines()]
        self.assertEqual([item['tick'] for item in outputs if item['type'] == 'world_snapshot'], list(range(51)))
        self.assertEqual([item for item in outputs if item['type'] == 'match_result'], [outputs[-1]])
        self.assertEqual(len(outputs[-1]['standings']), 2)


if __name__ == '__main__':
    unittest.main(argv=[sys.argv[0]])
