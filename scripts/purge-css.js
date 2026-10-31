#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { PurgeCSS } = require("purgecss");
const config = require("../purgecss.config.js");

// Generate build-time styles and lists of rejected selectors for review.
async function main() {
  const outputDirectory = path.join(__dirname, "..", "build", "purged-css");
  fs.mkdirSync(outputDirectory, { recursive: true });
  const results = await new PurgeCSS().purge(config);
  for (const result of results) {
    const name = path.basename(result.file);
    fs.writeFileSync(path.join(outputDirectory, name), result.css);
    fs.writeFileSync(path.join(outputDirectory, `${name}.removed.txt`), (result.rejected || []).join("\n") + "\n");
    const originalBytes = fs.statSync(result.file).size;
    const candidateBytes = Buffer.byteLength(result.css);
    console.log(`${name}: ${originalBytes} → ${candidateBytes} bytes; rejected selectors in ${name}.removed.txt`);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
