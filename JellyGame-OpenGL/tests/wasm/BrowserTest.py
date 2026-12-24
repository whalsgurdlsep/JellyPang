"""Run the packaged WASM replay in an isolated, headless Firefox profile."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
from threading import Event

finished = Event()
report = {}


class Handler(SimpleHTTPRequestHandler):
    extensions_map = dict(SimpleHTTPRequestHandler.extensions_map, **{
        '.wasm': 'application/wasm', '.mjs': 'text/javascript'})

    def log_message(self, *args):
        pass

    def do_POST(self):
        size = int(self.headers.get('Content-Length', '0'))
        if self.path != '/report' or not 0 < size <= 65536:
            self.send_error(400)
            return
        report.update(json.loads(self.rfile.read(size)))
        self.send_response(204)
        self.end_headers()
        finished.set()


def run(firefox, long_host_replay=False, single=False):
    handler = partial(Handler, directory=str(Path(__file__).resolve().parent))
    with tempfile.TemporaryDirectory(prefix='jelly-wasm-') as profile, \
            ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        url = 'http://127.0.0.1:%s/%s?test' % (server.server_port, 'Single.html' if single else '')
        if long_host_replay:
            url += '&host-reads'
        server.timeout = 0.25
        # Keep stdout machine-readable even when Firefox logs graphics diagnostics.
        process = subprocess.Popen([firefox, '-headless', '-no-remote', '-profile', profile, url],
                                   stdout=sys.stderr)
        try:
            deadline = time.monotonic() + (360 if long_host_replay else 150)
            while not finished.is_set():
                if process.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError('Firefox exited or timed out before reporting results')
                server.handle_request()
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
        print(json.dumps(report, ensure_ascii=False))
        if 'report' not in report or 'error' in report:
            raise RuntimeError('WASM browser test failed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('firefox', nargs='?', default='firefox')
    parser.add_argument('--host-reads', action='store_true', help='Compare both readers for a 150-second match')
    parser.add_argument('--single', action='store_true', help='Exercise the standalone offline worker')
    args = parser.parse_args()
    run(args.firefox, args.host_reads, args.single)
