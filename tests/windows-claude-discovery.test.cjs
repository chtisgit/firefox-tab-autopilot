'use strict';

// Verify native Claude executable discovery without requiring a Windows host.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync('native-host/tab-autopilot-helper.js', 'utf8');
const start = source.indexOf('function claudeCommand() {');
const end = source.indexOf('\n}', start) + 2;
assert.ok(start >= 0 && end > start, 'Claude discovery function exists');
const fn = source.slice(start, end);
function discover(platform, installed, override) {
  const inspected = [];
  const result = vm.runInNewContext(`(${fn})()`, {
    process: { platform, env: override ? { TAB_AUTOPILOT_CLI: override } : {} },
    path: platform === 'win32' ? path.win32 : path.posix,
    os: { homedir: () => platform === 'win32' ? 'C:\\Users\\Test User' : '/home/test' },
    fs: { constants: { X_OK: 1 }, accessSync(value) { inspected.push(value); if (!installed) throw new Error('missing'); } },
  });
  return { result, inspected };
}
assert.equal(discover('win32', true).result, 'C:\\Users\\Test User\\.local\\bin\\claude.exe');
assert.equal(discover('win32', false).result, 'claude.exe');
assert.equal(discover('win32', false, 'D:\\custom\\claude.exe').result, 'D:\\custom\\claude.exe');
assert.equal(discover('linux', true).result, '/home/test/.local/bin/claude');
assert.equal(discover('linux', false).result, 'claude');
console.log('Native Claude executable selection passed for Windows and Linux');
