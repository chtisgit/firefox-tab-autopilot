"use strict";

// Load bundled license text as plain text, only when the reader opens a notice.
const licensePaths = {
  "source-serif": "/assets/SourceSerif4.LICENSE",
  "markdown-it": "/vendor/markdown-it.LICENSE",
  "dompurify": "/vendor/dompurify.LICENSE",
};
for (const notice of document.querySelectorAll("details[data-license]")) {
  let loaded = false;
  notice.addEventListener("toggle", async () => {
    if (!notice.open || loaded) return;
    const output = notice.querySelector("pre");
    const path = licensePaths[notice.dataset.license];
    try {
      if (!path) throw new Error("Unknown license.");
      const response = await fetch(path);
      if (!response.ok) throw new Error("License file is unavailable.");
      output.textContent = await response.text();
      loaded = true;
    } catch (error) {
      output.textContent = `Could not load the license: ${error.message || error}`;
    }
  });
}
