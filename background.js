// Open the sidebar while Firefox still recognizes the toolbar click as a gesture.
browser.action.onClicked.addListener(() => {
  browser.sidebarAction.open().catch(console.error);
});

// Toggle the sidebar directly from the extension's keyboard shortcut.
browser.commands.onCommand.addListener((command) => {
  if (command === "toggle-side-panel") {
    browser.sidebarAction.toggle().catch(console.error);
  }
});

// Give each sidebar its own native connection, and close it with the sidebar.
browser.runtime.onConnect.addListener((sidebar) => {
  if (sidebar.name !== "tab-autopilot-helper" ||
      sidebar.sender?.id !== browser.runtime.id ||
      !sidebar.sender?.url?.startsWith(browser.runtime.getURL("sidepanel.html"))) {
    sidebar.disconnect();
    return;
  }

  let native;
  try {
    native = browser.runtime.connectNative("tab_autopilot_helper");
  } catch (error) {
    sidebar.postMessage({ type: "disconnected", error: String(error) });
    return;
  }

  native.onMessage.addListener((message) => sidebar.postMessage(message));
  native.onDisconnect.addListener(() => {
    const error = native.error?.message || browser.runtime.lastError?.message;
    try {
      sidebar.postMessage({ type: "disconnected", error: error || "Helper disconnected." });
    } catch (_) {
      // The sidebar may already have closed.
    }
  });
  sidebar.onMessage.addListener((message) => {
    try {
      native.postMessage(message);
    } catch (error) {
      sidebar.postMessage({ type: "disconnected", error: String(error) });
    }
  });
  sidebar.onDisconnect.addListener(() => native.disconnect());
});
