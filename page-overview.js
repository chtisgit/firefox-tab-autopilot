// Summarize a page or selected subtree in Firefox's isolated content-script world.
// This function is serialized by scripting.executeScript, so it has no outer dependencies.
function pageOverview(selector) {
  const root = selector ? document.querySelector(selector) : (document.body || document.documentElement);
  if (!root) throw new Error("No element matched the selector.");
  const maxElements = 10000;
  const maxItems = 120;
  const maxOutput = 48000;
  const skipTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD"]);
  const interesting = new Set(["MAIN", "ARTICLE", "SECTION", "NAV", "HEADER", "FOOTER", "ASIDE", "FORM", "DIALOG", "H1", "H2", "H3", "H4", "H5", "H6", "A", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "IMG"]);
  const roles = new Set(["main", "navigation", "banner", "contentinfo", "complementary", "article", "region", "dialog", "search", "form", "heading", "button", "link"]);
  const records = [];
  const stack = [{ element: root, parent: null }];
  let truncated = false;

  // Traverse visible elements once, omitting hidden subtrees and executable content.
  while (stack.length) {
    if (records.length >= maxElements) { truncated = true; break; }
    const { element, parent } = stack.pop();
    if (skipTags.has(element.tagName) || element.hidden || element.getAttribute("aria-hidden") === "true") continue;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") continue;
    const record = { element, parent, children: [], textLength: 0, preview: "", links: 0, controls: 0 };
    if (parent) parent.children.push(record);
    records.push(record);
    for (let child = element.lastElementChild; child; child = child.previousElementSibling) stack.push({ element: child, parent: record });
  }

  // Aggregate visible text and counts from the leaves to the root.
  for (let i = records.length - 1; i >= 0; i--) {
    const record = records[i];
    const byElement = new Map(record.children.map((child) => [child.element, child]));
    for (const child of record.element.childNodes) {
      let part = "";
      if (child.nodeType === 3) part = child.nodeValue.replace(/\s+/g, " ").trim();
      else if (child.nodeType === 1 && byElement.has(child)) {
        const descendant = byElement.get(child);
        record.textLength += descendant.textLength;
        record.links += descendant.links;
        record.controls += descendant.controls;
        part = descendant.preview;
      }
      if (child.nodeType === 3) record.textLength += part.length;
      if (part && record.preview.length < 160) record.preview = (record.preview + (record.preview ? " " : "") + part).slice(0, 160);
    }
    if (record.element.tagName === "A") record.links++;
    if (["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(record.element.tagName)) record.controls++;
  }

  // Prefer unique IDs and short class selectors; fall back to a verified positional path.
  function selectorFor(element) {
    const unique = (candidate) => {
      try { return document.querySelectorAll(candidate).length === 1 && document.querySelector(candidate) === element; }
      catch (_) { return false; }
    };
    if (element.id) {
      const id = `#${CSS.escape(element.id)}`;
      if (unique(id)) return id;
    }
    const tag = element.localName;
    const classes = Array.from(element.classList).slice(0, 3).map((name) => `.${CSS.escape(name)}`).join("");
    if (classes && unique(tag + classes)) return tag + classes;
    const parts = [];
    for (let current = element; current && current.nodeType === 1 && parts.length < 24; current = current.parentElement) {
      if (current.id) {
        const id = `#${CSS.escape(current.id)}`;
        try {
          if (document.querySelectorAll(id).length === 1) {
            parts.unshift(id);
            const candidate = parts.join(" > ");
            if (unique(candidate)) return candidate;
          }
        } catch (_) {}
      }
      let index = 1;
      for (let sibling = current.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.localName === current.localName) index++;
      }
      parts.unshift(`${current.localName}:nth-of-type(${index})`);
      const candidate = parts.join(" > ");
      if (candidate.length > 1000) break;
      if (unique(candidate)) return candidate;
    }
    return null;
  }

  const lines = [];
  const included = new Map();
  for (const record of records) {
    const element = record.element;
    const role = (element.getAttribute("role") || "").split(/\s+/)[0];
    const isInteresting = record === records[0] || interesting.has(element.tagName) || roles.has(role) ||
      ((element.tagName === "DIV" || element.tagName === "P") && record.textLength >= 300 &&
       (!record.parent || record.parent.textLength < 300 || record.parent.element === root));
    if (!isInteresting) continue;
    if (lines.length >= maxItems) { truncated = true; break; }
    let ancestor = record.parent;
    while (ancestor && !included.has(ancestor)) ancestor = ancestor.parent;
    const depth = ancestor ? included.get(ancestor) + 1 : 0;
    const nodeSelector = selectorFor(element);
    const details = [];
    if (nodeSelector) details.push(`selector: ${JSON.stringify(nodeSelector)}`);
    else details.push("no unique selector found");
    if (element.id) details.push(`id: ${JSON.stringify(element.id.slice(0, 120))}`);
    if (element.classList.length) details.push(`classes: ${JSON.stringify(Array.from(element.classList).slice(0, 5).map((name) => name.slice(0, 80)).join(" "))}`);
    if (role) details.push(`role: ${JSON.stringify(role.slice(0, 80))}`);
    const label = element.getAttribute("aria-label") || element.getAttribute("alt") || element.getAttribute("title");
    if (label) details.push(`label: ${JSON.stringify(label.slice(0, 160))}`);
    if (record.textLength) details.push(`${record.textLength} text characters`);
    if (record.links && element.tagName !== "A") details.push(`${record.links} links`);
    if (record.controls) details.push(`${record.controls} controls`);
    if (element.tagName === "A" && element.hasAttribute("href")) details.push(`href: ${JSON.stringify(element.href.slice(0, 500))}`);
    if (record.preview) details.push(`text: ${JSON.stringify(record.preview)}`);
    lines.push(`${"  ".repeat(depth)}- ${element.localName} (${details.join("; ")})`);
    included.set(record, depth);
  }
  const header = [`Page: ${JSON.stringify(document.title.slice(0, 500))}`, `URL: ${JSON.stringify(location.href.slice(0, 2000))}`, `Scope: ${JSON.stringify(selector || "document")}`, ""];
  const notice = "[Overview truncated by the extension.]";
  // Reserve space for a truncation notice and keep the response below the relay limit.
  while (lines.length && [...header, ...lines, notice].join("\n").length > maxOutput) { lines.pop(); truncated = true; }
  if (truncated) lines.push(notice);
  return [...header, ...lines].join("\n");
}

window.pageOverview = pageOverview;
