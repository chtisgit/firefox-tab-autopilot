// Injected on demand into the selected tab's isolated world. One port owns each overlay.
(() => {
  if (globalThis.tabAutopilotIndicators) return;
  const connections = new Set();
  const states = new Set(["running", "hidden"]);
  const MAX_HIGHLIGHTS = 20;
  const style = `
    :host { pointer-events: none !important; }
    *, *::before, *::after { box-sizing: border-box; pointer-events: none !important; }
    .border { position: absolute; inset: 0; border: 3px solid #d99045; box-shadow: inset 0 0 12px #d9904540; border-radius: 6px; }
    .border.running { animation: autopilot-pulse 1.4s ease-in-out infinite; }
    @keyframes autopilot-pulse { 50% { border-color: #aa551d; box-shadow: inset 0 0 18px #d9904570; } }
    .highlight { position: absolute; border: 4px solid #d629b3; border-radius: 4px; box-shadow: 0 0 0 2px #fff9; }
    @media (prefers-reduced-motion: reduce) { .border.running { animation: none; } }
  `;

  // Screenshot capture can hide every overlay on this document synchronously.
  globalThis.tabAutopilotIndicators = {
    hideAll() { for (const connection of connections) connection.hide(); },
  };

  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== "tab-autopilot-indicator" || port.sender?.id !== browser.runtime.id ||
        port.sender?.url !== browser.runtime.getURL("sidepanel.html")) return;
    let host = null;
    let root = null;
    let border = null;
    let selectors = [];
    let highlighted = [];
    let frame = null;
    let expiration = null;
    let expiresAt = Infinity;
    let lastResolution = -Infinity;
    let closed = false;

    function hide() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      host?.remove();
      host = root = border = null;
      highlighted = [];
      selectors = [];
    }
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(expiration);
      hide();
      connections.delete(connection);
      window.removeEventListener("pagehide", close);
      document.removeEventListener("visibilitychange", checkExpiration);
      try { port.disconnect(); } catch (_) {}
    }
    function checkExpiration() { if (Date.now() >= expiresAt) close(); }
    const connection = { hide };
    connections.add(connection);
    port.onDisconnect.addListener(close);

    function mount() {
      if (host?.isConnected) return;
      hide();
      host = document.createElement("div");
      host.setAttribute("aria-hidden", "true");
      host.setAttribute("inert", "");
      // Inline important declarations isolate the host from site styles. The
      // closed shadow root isolates its children, including the animation.
      for (const [property, value] of Object.entries({
        all: "initial", position: "fixed", inset: "0", display: "block",
        margin: "0", padding: "0", border: "0", width: "auto", height: "auto",
        "max-width": "none", "max-height": "none", "min-width": "0", "min-height": "0",
        transform: "none", opacity: "1", visibility: "visible", overflow: "hidden",
        "pointer-events": "none", "z-index": "2147483647", contain: "strict", isolation: "isolate",
      })) host.style.setProperty(property, value, "important");
      root = host.attachShadow({ mode: "closed" });
      const css = document.createElement("style");
      css.textContent = style;
      border = document.createElement("div");
      border.className = "border";
      root.append(css, border);
      document.documentElement.append(host);
    }

    function resolveElements() {
      const elements = new Set();
      for (const selector of selectors) {
        try {
          for (const element of document.querySelectorAll(selector)) {
            if (element === host || elements.has(element)) continue;
            elements.add(element);
            if (elements.size >= MAX_HIGHLIGHTS) break;
          }
        } catch (_) {
          // A malformed or unavailable selector affects feedback only.
        }
        if (elements.size >= MAX_HIGHLIGHTS) break;
      }
      for (const item of highlighted) item.outline.remove();
      highlighted = Array.from(elements, (element) => {
        const outline = document.createElement("div");
        outline.className = "highlight";
        root.append(outline);
        return { element, outline };
      });
    }

    function positionHighlights(now) {
      frame = null;
      if (!host?.isConnected || !selectors.length || closed) return;
      // Re-resolve periodically for replacing DOM elements, and follow layout at
      // animation-frame speed without continuously querying the whole document.
      if (now - lastResolution >= 250) {
        resolveElements();
        lastResolution = now;
      }
      for (const { element, outline } of highlighted) {
        const rect = element.getBoundingClientRect();
        const left = Math.max(0, rect.left);
        const top = Math.max(0, rect.top);
        const right = Math.min(window.innerWidth, rect.right);
        const bottom = Math.min(window.innerHeight, rect.bottom);
        if (!element.isConnected || right <= left || bottom <= top || getComputedStyle(element).visibility !== "visible") {
          outline.hidden = true;
          continue;
        }
        outline.hidden = false;
        Object.assign(outline.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
      }
      frame = requestAnimationFrame(positionHighlights);
    }

    port.onMessage.addListener((message) => {
      if (closed) return;
      if (message?.renew === true) {
        clearTimeout(expiration);
        expiresAt = Date.now() + 120000;
        expiration = setTimeout(close, 120000);
        return;
      }
      if (!states.has(message?.state) || !Number.isSafeInteger(message.sequence)) return;
      clearTimeout(expiration);
      expiresAt = Math.min(Date.now() + 120000, message.expiresAt || Infinity);
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        hide();
        port.postMessage({ sequence: message.sequence, ok: false });
        return;
      }
      expiration = setTimeout(close, remaining);
      try {
        if (message.state === "hidden") hide();
        else {
          mount();
          border.className = `border ${message.state}`;
          if (frame !== null) cancelAnimationFrame(frame);
          frame = null;
          for (const item of highlighted) item.outline.remove();
          highlighted = [];
          selectors = message.state === "running" && Array.isArray(message.selectors) ?
            message.selectors.filter(selector => typeof selector === "string" && selector.length > 0 && selector.length <= 2048).slice(0, 10) : [];
          lastResolution = -Infinity;
          if (selectors.length) positionHighlights(performance.now());
        }
        port.postMessage({ sequence: message.sequence, ok: true, visibleHighlights: highlighted.some(item => !item.outline.hidden) });
      } catch (_) {
        hide();
        try { port.postMessage({ sequence: message.sequence, ok: false }); } catch (_) {}
      }
    });
    // The port normally disconnects when the sidebar or document disappears.
    // pagehide also removes the overlay before a document enters the history cache.
    window.addEventListener("pagehide", close, { once: true });
    document.addEventListener("visibilitychange", checkExpiration);
  });
})();
