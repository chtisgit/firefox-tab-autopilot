#!/usr/bin/env node
'use strict';

// Test the same filesystem socket approach as the helper across two processes.
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');

if (process.argv[2] === '--client') {
  const socket = net.createConnection(process.argv[3]);
  socket.setEncoding('utf8');
  socket.on('connect', () => socket.end(process.argv[4]));
  socket.on('error', (error) => { console.error(`Client: ${error.message}`); process.exitCode = 1; });
} else {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tab-autopilot-probe-'));
  const socketPath = path.join(directory, 'mcp.sock');
  const nonce = randomBytes(16).toString('hex');
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let received = '';
    socket.setEncoding('utf8');
    socket.on('data', (data) => { received += data; });
    socket.on('end', () => {
      if (received === nonce) finish(null);
      else finish(new Error('The client message did not match.'));
    });
    socket.on('error', finish);
  });
  let child;
  let finished = false;
  // End with a clear result and release the temporary socket and directory.
  function finish(error) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (child && child.exitCode === null) child.kill();
    for (const socket of sockets) socket.destroy();
    const report = () => {
      try { fs.rmSync(directory, { recursive: true, force: true }); } catch (cleanupError) { console.error(`Cleanup: ${cleanupError.message}`); }
      if (error) { console.error(`FAIL: filesystem socket probe: ${error.message}`); process.exitCode = 1; }
      else console.log(`PASS: two ${process.versions.bun ? 'Bun' : 'Node.js'} processes exchanged a message over a filesystem socket.`);
    };
    if (server.listening) server.close(report);
    else report();
  }
  const timer = setTimeout(() => finish(new Error('Timed out after 10 seconds.')), 10000);
  server.on('error', finish);
  server.listen(socketPath, () => {
    child = spawn(process.execPath, [__filename, '--client', socketPath, nonce], { stdio: ['ignore', 'ignore', 'pipe'] });
    let errorText = '';
    child.stderr.on('data', (chunk) => { errorText += chunk; });
    child.on('error', finish);
    child.on('exit', (code) => { if (code && !finished) finish(new Error(errorText.trim() || `Client exited with code ${code}.`)); });
  });
}
