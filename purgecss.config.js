// Purge project-authored CSS when building the extension.
module.exports = {
  content: [
    "sidepanel.html",
    "privacy.html",
    "attribution.html",
    "attribution.js",
    "sidebar.js",
    "page-overview.js",
    // Markdown elements are created at runtime by the bundled renderer.
    { raw: '<article class="chat-message assistant"><h1></h1><h2></h2><h3></h3><h4></h4><h5></h5><h6></h6><p><a></a><strong></strong><em></em><s></s><code></code><br></p><pre><code class="language-js"></code></pre><blockquote></blockquote><ul><li></li></ul><ol><li></li></ol><table><thead><tr><th></th></tr></thead><tbody><tr><td></td></tr></tbody></table><hr></article>', extension: "html" },
  ],
  css: ["sidebar.css", "privacy.css"],
  // Avoid dropping theme variables, font faces, or animations referenced indirectly.
  variables: false,
  fontFace: false,
  keyframes: false,
  safelist: {
    standard: ["cds-root", "chat-message", "user", "assistant", "error", "tool-entry", /^language-/],
  },
  rejected: true,
  rejectedCss: false,
};
