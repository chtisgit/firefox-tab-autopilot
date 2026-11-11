#!/usr/bin/env python3
"""Exercise native-message protocol negotiation in isolated helper processes."""
import json
import shutil
import struct
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROTOCOL = json.loads((ROOT / 'native-host/protocol-version.json').read_text())['version']
BOOTSTRAP = r'''const net = require('node:net'); const { EventEmitter } = require('node:events');
net.createServer = () => { const server = new EventEmitter(); server.listen = (path, cb) => { server.listening = true; process.nextTick(cb); }; server.close = () => { server.listening = false; }; return server; };
require('node:os').homedir = () => HOME_PATH; require(HELPER_PATH);'''

def send(process, message):
    payload = json.dumps(message).encode()
    process.stdin.write(struct.pack('=I', len(payload)) + payload)
    process.stdin.flush()
    header = process.stdout.read(4)
    assert len(header) == 4, 'helper exited before replying'
    size = struct.unpack('=I', header)[0]
    return json.loads(process.stdout.read(size))

def start(runtime, home, helper):
    code = BOOTSTRAP.replace('HOME_PATH', json.dumps(str(home))).replace('HELPER_PATH', json.dumps(str(helper)))
    return subprocess.Popen([runtime, '-e', code], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

def stop(process):
    process.stdin.close()
    assert process.wait(timeout=5) == 0, process.stderr.read().decode()

for runtime in filter(None, (shutil.which('node'), shutil.which('bun'))):
    with tempfile.TemporaryDirectory(prefix='tab-autopilot-protocol-') as temp:
        home = Path(temp)
        helper = ROOT / 'native-host/tab-autopilot-helper.js'
        first = start(runtime, home, helper)
        second = start(runtime, home, helper)
        try:
            for index, process in enumerate((first, second), start=1):
                assert send(process, {'type': 'ping', 'id': 'old'})['protocolVersion'] == PROTOCOL
                denied = send(process, {'type': 'open_chat', 'id': 'no-version', 'conversationId': f'12345678-1234-4234-8234-123456789ab{index}', 'create': True})
                assert denied['type'] == 'open_chat_error' and 'protocol' in denied['error']
                assert send(process, {'type': 'ping', 'id': 'wrong', 'protocolVersion': PROTOCOL + 1})['protocolVersion'] == PROTOCOL
                assert send(process, {'type': 'open_chat', 'id': 'wrong-version'})['type'] == 'open_chat_error'
                assert send(process, {'type': 'ping', 'id': 'matching', 'protocolVersion': PROTOCOL})['protocolVersion'] == PROTOCOL
                opened = send(process, {'type': 'open_chat', 'id': 'matching', 'conversationId': f'12345678-1234-4234-8234-123456789ab{index}', 'create': True})
                assert opened['type'] == 'open_chat_done', opened
        finally:
            stop(first)
            stop(second)
        # A damaged or absent installed version must not silently become compatible.
        copied = home / 'copy'
        copied.mkdir()
        shutil.copyfile(helper, copied / helper.name)
        for contents in (None, '{invalid json', '{"version":0}'):
            version = copied / 'protocol-version.json'
            if contents is None:
                version.unlink(missing_ok=True)
            else:
                version.write_text(contents)
            process = start(runtime, home, copied / helper.name)
            try:
                assert send(process, {'type': 'ping', 'id': 'test', 'protocolVersion': PROTOCOL})['protocolVersion'] is None
                assert send(process, {'type': 'open_chat', 'id': 'test'})['type'] == 'open_chat_error'
            finally:
                stop(process)
        print(f'{runtime}: incompatible, matching, concurrent and damaged-version helper handshakes passed')
