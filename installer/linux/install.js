#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");

// Quote an absolute executable path as one literal POSIX shell argument.
function shellQuote(value) {
  return "'" + value.replace(/'/g, "'\\''") + "'";
}

// Register a launcher with the absolute Node path, including NVM installations.
function install() {
  if (process.platform !== "linux") throw new Error("This installer currently supports Linux only.");
  const hostDir = path.join(os.homedir(), ".mozilla", "native-messaging-hosts");
  const manifestPath = path.join(hostDir, "tab_autopilot_helper.json");
  const installDir = path.join(os.homedir(), ".config", "firefox-tab-autopilot");
  const launcherPath = path.join(installDir, "launch-helper.sh");
  const helperPath = path.join(installDir, "tab-autopilot-helper.js");
  const markerPath = path.join(installDir, "install-manifest.json");
  const legacyFiles = ["tab-autopilot-helper.js", "browser-mcp.js", "uninstall.js", "launch-helper.sh"];
  const files = [...legacyFiles, "protocol-version.json"];
  const manifest = {
    name: "tab_autopilot_helper",
    description: "Local helper for Tab Autopilot",
    path: launcherPath,
    type: "stdio",
    allowed_extensions: ["tab-autopilot@local.invalid"],
  };
  let registrationStat;
  try { registrationStat = fs.lstatSync(manifestPath); } catch (error) { if (error.code !== "ENOENT") throw error; }
  if (registrationStat) {
    if (!registrationStat.isFile()) throw new Error(`Registration is not a regular file: ${manifestPath}`);
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const knownPath = current.path === launcherPath;
    if (current.name !== manifest.name || current.type !== manifest.type || !knownPath ||
        JSON.stringify(current.allowed_extensions) !== JSON.stringify(manifest.allowed_extensions)) {
      throw new Error(`A different helper is already registered at ${manifestPath}; leave it intact and resolve the conflict manually.`);
    }
  }
  // Do not overwrite files in an unrelated or locally modified installation.
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  const statIfPresent = (name) => { try { return fs.lstatSync(name); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };
  const installStat = statIfPresent(installDir);
  if (installStat) {
    if (!installStat.isDirectory()) throw new Error(`Installation path is not a directory: ${installDir}`);
    const markerStat = statIfPresent(markerPath);
    if (markerStat) {
      if (!markerStat.isFile()) throw new Error(`Invalid installation manifest: ${markerPath}`);
      const previous = JSON.parse(fs.readFileSync(markerPath, "utf8"));
      if (previous.version !== 1 || !previous.files || legacyFiles.some((name) => !/^[a-f0-9]{64}$/.test(previous.files[name] || "")) ||
          (previous.files["protocol-version.json"] !== undefined && !/^[a-f0-9]{64}$/.test(previous.files["protocol-version.json"]))) throw new Error(`Invalid installation manifest: ${markerPath}`);
      for (const name of files) {
        const target = path.join(installDir, name);
        const stat = statIfPresent(target);
        if (stat && (!stat.isFile() || hash(fs.readFileSync(target)) !== previous.files[name])) throw new Error(`Installed file has been modified: ${target}`);
      }
    } else if (fs.readdirSync(installDir).length) {
      throw new Error(`Installation directory is not empty: ${installDir}`);
    }
  }
  const contents = {};
  // The uninstaller is alongside this script; the helper and protocol live in native-host.
  for (const name of files.filter((name) => name !== "launch-helper.sh")) {
    const sourceDir = name === "uninstall.js" ? __dirname : path.join(__dirname, "..", "..", "native-host");
    contents[name] = fs.readFileSync(path.join(sourceDir, name));
  }
  contents["launch-helper.sh"] = Buffer.from(`#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(helperPath)} "$@"\n`);
  fs.mkdirSync(installDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(hostDir, { recursive: true });
  for (const name of files) {
    const target = path.join(installDir, name);
    fs.writeFileSync(target, contents[name], { mode: 0o700 });
    fs.chmodSync(target, 0o700);
  }
  fs.writeFileSync(markerPath, JSON.stringify({ version: 1, files: Object.fromEntries(files.map((name) => [name, hash(contents[name])])) }, null, 2) + "\n", { mode: 0o600 });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`Registered Firefox native helper: ${manifestPath}`);
  console.log(`Installed helper: ${installDir}`);
  console.log(`JavaScript runtime: ${process.execPath}`);
}

try {
  install();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
