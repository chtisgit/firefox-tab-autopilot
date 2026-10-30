#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// Quote an absolute executable path as one literal POSIX shell argument.
function shellQuote(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

// Register a launcher with the absolute Node path, including NVM installations.
function install() {
  if (process.platform !== "linux") throw new Error("This installer currently supports Linux only.");
  const hostDir = path.join(os.homedir(), ".mozilla", "native-messaging-hosts");
  const manifestPath = path.join(hostDir, "claude_firefox_helper.json");
  const launcherPath = path.join(__dirname, "launch-helper.sh");
  const helperPath = path.join(__dirname, "claude-firefox-helper.js");
  const oldHelperPath = path.join(__dirname, "claude_firefox_helper.py");
  const manifest = {
    name: "claude_firefox_helper",
    description: "Local helper for the Claude Firefox sidebar",
    path: launcherPath,
    type: "stdio",
    allowed_extensions: ["claude-firefox-port@local.invalid"],
  };
  if (fs.existsSync(manifestPath)) {
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const knownPath = current.path === launcherPath || current.path === oldHelperPath;
    if (current.name !== manifest.name || current.type !== manifest.type || !knownPath ||
        JSON.stringify(current.allowed_extensions) !== JSON.stringify(manifest.allowed_extensions)) {
      throw new Error(`A different helper is already registered at ${manifestPath}; leave it intact and resolve the conflict manually.`);
    }
  }
  fs.mkdirSync(hostDir, { recursive: true });
  fs.writeFileSync(launcherPath, `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(helperPath)} "$@"\n`, { mode: 0o755 });
  fs.chmodSync(launcherPath, 0o755);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`Registered Firefox native helper: ${manifestPath}`);
  console.log(`Node executable: ${process.execPath}`);
}

try {
  install();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
