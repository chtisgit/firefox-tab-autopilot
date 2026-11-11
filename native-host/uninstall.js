#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createHash } = require("node:crypto");

// Remove only the registered host and unmodified files from our installation.
function uninstall() {
  if (process.platform !== "linux") throw new Error("This uninstaller currently supports Linux only.");
  const manifestPath = path.join(os.homedir(), ".mozilla", "native-messaging-hosts", "tab_autopilot_helper.json");
  const installDir = path.join(os.homedir(), ".config", "firefox-tab-autopilot");
  const launcherPath = path.join(installDir, "launch-helper.sh");
  const markerPath = path.join(installDir, "install-manifest.json");
  const legacyFiles = ["tab-autopilot-helper.js", "browser-mcp.js", "uninstall.js", "launch-helper.sh"];
  const files = [...legacyFiles, "protocol-version.json"];
  const statIfPresent = (name) => { try { return fs.lstatSync(name); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };
  const manifestStat = statIfPresent(manifestPath);
  if (manifestStat) {
    if (!manifestStat.isFile()) throw new Error(`Registration is not a regular file: ${manifestPath}`);
    const current = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    if (current.name !== "tab_autopilot_helper" || current.type !== "stdio" || current.path !== launcherPath ||
        JSON.stringify(current.allowed_extensions) !== JSON.stringify(["tab-autopilot@local.invalid"])) {
      throw new Error(`A different helper is registered at ${manifestPath}; leave it intact and resolve the conflict manually.`);
    }
  }
  const directoryStat = statIfPresent(installDir);
  if (directoryStat && !directoryStat.isDirectory()) throw new Error(`Installation path is not a directory: ${installDir}`);
  const markerStat = statIfPresent(markerPath);
  let installed = [];
  if (markerStat) {
    if (!markerStat.isFile()) throw new Error(`Invalid installation manifest: ${markerPath}`);
    const marker = JSON.parse(fs.readFileSync(markerPath, "utf8"));
    if (marker.version !== 1 || !marker.files || legacyFiles.some((name) => !/^[a-f0-9]{64}$/.test(marker.files[name] || "")) ||
        (marker.files["protocol-version.json"] !== undefined && !/^[a-f0-9]{64}$/.test(marker.files["protocol-version.json"]))) throw new Error(`Invalid installation manifest: ${markerPath}`);
    // Check every file before removing anything, so modified files are preserved.
    for (const name of files) {
      if (marker.files[name] === undefined) continue;
      const target = path.join(installDir, name);
      const stat = statIfPresent(target);
      if (!stat) continue;
      if (!stat.isFile() || createHash("sha256").update(fs.readFileSync(target)).digest("hex") !== marker.files[name]) throw new Error(`Installed file has been modified: ${target}`);
      installed.push(target);
    }
  } else if (directoryStat && files.some((name) => statIfPresent(path.join(installDir, name)))) {
    throw new Error(`Installation manifest is missing: ${markerPath}`);
  }
  if (manifestStat) fs.unlinkSync(manifestPath);
  for (const target of installed) fs.unlinkSync(target);
  if (markerStat) fs.unlinkSync(markerPath);
  // Leave the directory in place if it contains files we did not install.
  if (directoryStat && fs.readdirSync(installDir).length === 0) fs.rmdirSync(installDir);
  console.log(manifestStat || markerStat ? "Uninstalled the Firefox native helper." : "The Firefox native helper is already uninstalled.");
}

try {
  uninstall();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
