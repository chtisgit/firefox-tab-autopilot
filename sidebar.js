const status = document.querySelector("#status");
const detail = document.querySelector("#detail");
const reconnect = document.querySelector("#reconnect");
const helperInstall = document.querySelector("#helper-install");
const connectionView = document.querySelector("#connection-view");
const chatView = document.querySelector("#chat-view");
const connectionIndicator = document.querySelector("#connection-indicator");
const newChat = document.querySelector("#new-chat");
const targetBar = document.querySelector("#tab-target");
const targetSummary = document.querySelector(".tab-target-summary");
const targetTitle = document.querySelector("#target-title");
const targetActions = document.querySelector(".tab-target-actions");
const switchTarget = document.querySelector("#switch-target");
const goToTarget = document.querySelector("#go-to-target");
const switchDialog = document.querySelector("#switch-target-dialog");
const switchName = document.querySelector("#switch-target-name");
const switchUrl = document.querySelector("#switch-target-url");
const cancelTarget = document.querySelector("#cancel-target");
const confirmTarget = document.querySelector("#confirm-target");
const composer = document.querySelector(".composer");
const message = document.querySelector("#message");
const send = document.querySelector("#send");
const model = document.querySelector("#model");
const effort = document.querySelector("#effort");
const skipApproval = document.querySelector("#skip-approval");
const permissionNote = document.querySelector("#permission-note");
const storageNote = document.querySelector("#storage-note");
const welcome = document.querySelector("#chat-welcome");
const messages = document.querySelector("#messages");
const generationStatus = document.querySelector("#generation-status");
const generationLabel = document.querySelector("#generation-label");
const approval = document.querySelector("#tool-approval");
const toolDescription = document.querySelector("#tool-description");
const toolUrl = document.querySelector("#tool-url");
const toolCode = document.querySelector("#tool-code");
const toolCountdown = document.querySelector("#tool-countdown");
const toolCountdownTime = document.querySelector("#tool-countdown-time");
const toolAllow = document.querySelector("#tool-allow");
const toolDeny = document.querySelector("#tool-deny");
const toolDetails = document.querySelector("#tool-details");
const toolDetailsTitle = document.querySelector("#tool-details-title");
const toolDetailsUrl = document.querySelector("#tool-details-url");
const toolDetailsOperationLabel = document.querySelector("#tool-details-operation-label");
const toolDetailsOperation = document.querySelector("#tool-details-operation");
const toolDetailsOutcome = document.querySelector("#tool-details-outcome");
const toolDetailsOutput = document.querySelector("#tool-details-output");
const toolDetailsImage = document.querySelector("#tool-details-image");
const toolDetailsImageNote = document.querySelector("#tool-details-image-note");
let toolQueue = [];
let currentTool = null;
let toolPhase = null;
let cancelPageOperation = null;
let toolIndicator = null;
let indicatorHeartbeat = null;
let toolCountdownTimer = null;
let connection;
let handshakeTimer;
let turn = null;
let conversationStarted = false;
let hasClaudeSession = false;
let lastSuccessfulTabId;
let resetRequestId = null;
let scrollScheduled = false;
let conversationKey;
let conversationId;
let workspaceReady = false;
let history = [];
let saveQueue = Promise.resolve();
let saveTimer;
let storageFailed = false;
let pendingConversationId = null;
let protocolVersion;
let sidebarWindowId;
let targetTab = null;
let activeTab = null;
let targetReady = false;
let targetPending = true;
let changingTarget = false;
let targetRefresh = 0;
let proposedTarget = null;
const TARGET_WINDOW_KEY = "tab-autopilot-target";
const TARGET_TAB_KEY = "tab-autopilot-tab-id";
const MAX_PROMPT_BYTES = 16 * 1024 * 1024;
const CHUNK_UNITS = 32 * 1024;
const PAGE_TOOL_TIMEOUT_MS = 30000;
const MAX_IMAGE_BASE64 = 900000;
const MAX_SCREENSHOT_HISTORY = 4 * 1024 * 1024;
const CAPTURE_PERMISSION = { origins: ["<all_urls>"] };

function validImage(image) {
  return image?.mimeType === "image/jpeg" && Number.isInteger(image.width) && image.width > 0 && image.width <= 1600 &&
    Number.isInteger(image.height) && image.height > 0 && image.height <= 1600 &&
    typeof image.data === "string" && image.data.length <= MAX_IMAGE_BASE64 && image.data.length % 4 === 0 &&
    /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(image.data);
}

// Keep the newest screenshots within a per-conversation storage budget.
function limitScreenshots(entries, budget = MAX_SCREENSHOT_HISTORY) {
  let total = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry.image) continue;
    if (!validImage(entry.image) || total + entry.image.data.length > budget) delete entry.image;
    else total += entry.image.data.length;
  }
}

// Serialize snapshots so an older asynchronous write cannot overwrite a newer one.
function saveConversation() {
  clearTimeout(saveTimer);
  const state = JSON.parse(JSON.stringify({ version: 1, conversationId, workspaceReady, conversationStarted, hasClaudeSession, model: model.value, effort: effort.value, history, interrupted: !!turn }));
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    if (state.conversationId === conversationId) {
      for (const [index, entry] of state.history.entries()) {
        if (entry.image && !history[index]?.image) delete entry.image;
      }
    }
    try {
      await browser.storage.local.set({ [conversationKey]: state });
    } catch (error) {
      // If image retention hits a storage quota, preserve the text transcript.
      if (!state.history.some((entry) => entry.image)) throw error;
      limitScreenshots(state.history, 0);
      await browser.storage.local.set({ [conversationKey]: state });
      // Only remove images from the same conversation and entries already attempted.
      if (state.conversationId === conversationId) {
        for (const [index, entry] of state.history.entries()) {
          if (entry.request?.name === "take_screenshot" && history[index]?.request?.name === "take_screenshot") delete history[index].image;
        }
      }
      storageNote.textContent = "Screenshot previews could not be saved. The conversation was saved without them.";
      storageNote.hidden = false;
    }
  });
  return saveQueue.catch((error) => {
    storageFailed = true;
    storageNote.textContent = `Could not save this conversation: ${error.message || error}`;
    storageNote.hidden = false;
    updateComposer();
    throw error;
  });
}

// Coalesce streamed updates while saving completed turns immediately.
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void saveConversation().catch(() => {}); }, 300);
}

// Update a transcript entry without interpreting the text as HTML.
function setMessageText(element, text, isError = false) {
  if (element.record) { element.record.text = text; if (isError) element.record.error = true; }
  element.textContent = text;
  if (isError) element.classList.add("error");
  scheduleSave();
}
// Render Markdown without raw HTML or remote images; sanitize the generated HTML too.
const markdown = window.markdownit({ html: false });
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);

// Render streamed Markdown while retaining its original text for subsequent chunks.
function renderAssistant(element, text) {
  element.innerHTML = window.DOMPurify.sanitize(markdown.render(text), { USE_PROFILES: { html: true } });
  for (const link of element.querySelectorAll("a")) {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  }
}

// Scroll after layout so changes in the composer do not hide the latest message.
function scrollToLatest() {
  if (scrollScheduled) return;
  scrollScheduled = true;
  requestAnimationFrame(() => {
    scrollScheduled = false;
    if (!messages.hidden) messages.scrollTop = messages.scrollHeight;
  });
}

// Keep composer controls in sync with the active turn and conversation.
function updateComposer() {
  const wasGenerating = !generationStatus.hidden;
  generationStatus.hidden = !turn;
  if (turn) generationLabel.textContent = toolPhase || "Claude is generating…";
  const busy = !!turn || !!resetRequestId;
  send.disabled = busy || changingTarget || !targetReady || !(targetPending ? activeTab : targetTab) || storageFailed || !message.value.trim();
  model.disabled = effort.disabled = conversationStarted || busy;
  newChat.disabled = busy || storageFailed || chatView.hidden;
  message.disabled = !!resetRequestId;
  updateTargetControls();
  if (wasGenerating !== !!turn) scrollToLatest();
}

// Display the chosen target and actions for the active tab in this window.
function updateTargetControls() {
  targetBar.hidden = chatView.hidden || !targetReady || targetPending || (!targetTab && !activeTab);
  targetSummary.hidden = !targetTab;
  targetTitle.textContent = targetTab ? (targetTab.title || targetTab.url || "Untitled tab") : "";
  targetTitle.title = targetTab?.url || "";
  const different = !targetPending && !!activeTab && activeTab.id !== targetTab?.id;
  targetActions.hidden = !different;
  switchTarget.hidden = !different;
  switchTarget.disabled = !!turn || !!resetRequestId || changingTarget;
  goToTarget.hidden = !different || !targetTab;
  goToTarget.disabled = changingTarget;
}

// Refresh only this window's active tab and target; stale queries cannot overwrite newer events.
async function refreshTarget() {
  if (sidebarWindowId == null || !targetReady) return;
  const serial = ++targetRefresh;
  const [tabs, selected] = await Promise.all([
    browser.tabs.query({ windowId: sidebarWindowId }),
    targetTab ? browser.tabs.get(targetTab.id).catch(() => null) : Promise.resolve(null),
  ]);
  if (serial !== targetRefresh) return;
  activeTab = tabs.find((tab) => tab.active) || null;
  targetTab = selected?.windowId === sidebarWindowId ? selected : null;
  updateComposer();
}

// Restore a target using a tab session marker, avoiding reuse of transient tab IDs.
async function initializeTarget() {
  const marker = await browser.sessions.getWindowValue(sidebarWindowId, TARGET_WINDOW_KEY);
  const tabs = await browser.tabs.query({ windowId: sidebarWindowId });
  activeTab = tabs.find((tab) => tab.active) || null;
  targetPending = marker == null || marker === "pending";
  if (typeof marker === "string" && marker !== "none" && marker !== "pending") {
    const markers = await Promise.all(tabs.map((tab) => browser.sessions.getTabValue(tab.id, TARGET_TAB_KEY).catch(() => null)));
    const matches = tabs.filter((tab, index) => markers[index] === marker);
    targetTab = matches.length === 1 ? matches[0] : null;
  } else targetTab = null;
  targetReady = true;
  await refreshTarget();
}

// Ask before assigning the active tab as the new automation target.
switchTarget.addEventListener("click", () => {
  if (targetPending || !activeTab || turn || resetRequestId || changingTarget || activeTab.id === targetTab?.id) return;
  proposedTarget = { id: activeTab.id, title: activeTab.title || "Untitled tab", url: activeTab.url || "" };
  switchName.textContent = proposedTarget.title;
  switchUrl.textContent = proposedTarget.url || "No address available";
  switchDialog.showModal();
  cancelTarget.focus();
});
cancelTarget.addEventListener("click", () => switchDialog.close());
confirmTarget.addEventListener("click", async () => {
  if (!proposedTarget || turn || resetRequestId || changingTarget) return;
  const proposed = proposedTarget;
  changingTarget = true;
  confirmTarget.disabled = true;
  updateComposer();
  try {
    const tab = await browser.tabs.get(proposed.id);
    if (!tab.active || tab.windowId !== sidebarWindowId || (tab.url || "") !== proposed.url) throw new Error("The selected tab changed. Please try again.");
    const marker = crypto.randomUUID();
    await browser.sessions.setTabValue(tab.id, TARGET_TAB_KEY, marker);
    const current = await browser.tabs.get(tab.id);
    if (!current.active || current.windowId !== sidebarWindowId || (current.url || "") !== proposed.url || turn || resetRequestId) throw new Error("The selected tab changed. Please try again.");
    await browser.sessions.setWindowValue(sidebarWindowId, TARGET_WINDOW_KEY, marker);
    targetTab = current;
    switchDialog.close();
    await refreshTarget();
  } catch (error) {
    switchDialog.close();
    permissionNote.textContent = `Could not change automation tab: ${error.message || error}`;
    permissionNote.hidden = false;
  } finally {
    proposedTarget = null;
    changingTarget = false;
    confirmTarget.disabled = false;
    updateComposer();
  }
});
goToTarget.addEventListener("click", () => {
  if (targetTab) void browser.tabs.update(targetTab.id, { active: true }).catch(() => refreshTarget());
});
browser.tabs.onActivated.addListener((info) => { if (info.windowId === sidebarWindowId) void refreshTarget().catch(console.error); });
browser.tabs.onUpdated.addListener((id, change) => {
  if (id === turn?.tab?.id) {
    if (change.status === "loading") {
      stopToolIndicator();
      turn.indicatorSelectors = [];
    } else if (change.status === "complete" || change.url) {
      if (!toolIndicator && turn.indicatorStarted) void updateTurnIndicator(turn);
    }
  }
  if (id === targetTab?.id || id === activeTab?.id) void refreshTarget().catch(console.error);
});
browser.tabs.onRemoved.addListener((id) => {
  if (id === toolIndicator?.tabId) stopToolIndicator();
  if (id === targetTab?.id) {
    targetTab = null;
    void browser.sessions.setWindowValue(sidebarWindowId, TARGET_WINDOW_KEY, "none").catch(console.error);
  }
  void refreshTarget().catch(console.error);
});
browser.tabs.onDetached.addListener((id, info) => {
  if (id === toolIndicator?.tabId) stopToolIndicator();
  if (info.oldWindowId === sidebarWindowId && id === targetTab?.id) {
    targetTab = null;
    void browser.sessions.setWindowValue(sidebarWindowId, TARGET_WINDOW_KEY, "none").catch(console.error);
    void refreshTarget().catch(console.error);
  }
});

// Add plain text to the conversation without interpreting model output as HTML.
function addMessage(kind, text, saved = null) {
  welcome.hidden = true;
  messages.hidden = false;
  const element = document.createElement("div");
  element.className = `chat-message ${kind}`;
  element.textContent = text;
  element.record = saved || { kind, text };
  if (!saved) { history.push(element.record); scheduleSave(); }
  if (element.record.error) element.classList.add("error");
  if (saved && kind === "assistant" && !saved.error) renderAssistant(element, text);
  messages.append(element);
  scrollToLatest();
  return element;
}

// Add a clickable record of a page operation and its outcome to the chat.
function addToolEntry(request, ok, result, pageUrl, saved = null, image = null) {
  const isScreenshot = request.name === "take_screenshot";
  const isScript = request.name === "execute_script";
  const isNavigation = request.name === "navigate";
  const button = document.createElement("button");
  const record = saved || { kind: "tool", request: { name: request.name, arguments: request.arguments }, ok, result, pageUrl };
  if (!saved) {
    if (isScreenshot && ok && validImage(image)) record.image = image;
    history.push(record);
    limitScreenshots(history);
    scheduleSave();
  }
  button.type = "button";
  button.className = "tool-entry";
  const label = isScreenshot ? "captured a screenshot" : isNavigation ? "navigated the page" : isScript ? "ran a script" : "viewed the page overview";
  button.textContent = ok ? `🔧 Claude ${label}.` : `🔧 Claude's ${isScreenshot ? "screenshot" : isNavigation ? "navigation" : isScript ? "script" : "page overview"} did not complete.`;
  button.addEventListener("click", () => {
    toolDetailsTitle.textContent = isScreenshot ? "Screenshot" : isNavigation ? "Navigation" : isScript ? "Script execution" : "Page overview";
    toolDetailsUrl.textContent = pageUrl || "No page selected";
    toolDetailsOperationLabel.textContent = isScreenshot ? "Capture area" : isNavigation ? "Requested navigation" : isScript ? "Script" : "Overview scope";
    toolDetailsOperation.textContent = isNavigation ? navigationDescription(request.arguments) : isScript ? (request.arguments?.code || "No script provided") :
      (request.arguments?.selector ? `CSS selector: ${request.arguments.selector}` : isScreenshot ? "Visible viewport" : "Whole page");
    if (isScript && request.arguments?.highlightSelectors?.length) toolDetailsOperation.textContent += `\n\nRequested highlighting:\n${request.arguments.highlightSelectors.join("\n")}`;
    toolDetailsOutcome.textContent = ok ? "Completed" : "Not completed";
    // Format complete JSON for readability; truncated output and errors stay as sent.
    try { toolDetailsOutput.textContent = JSON.stringify(JSON.parse(result), null, 2); }
    catch (_) { toolDetailsOutput.textContent = result; }
    toolDetailsImage.hidden = true;
    toolDetailsImage.removeAttribute("src");
    toolDetailsImageNote.hidden = true;
    if (isScreenshot && ok) {
      if (validImage(record.image)) {
        toolDetailsImage.src = `data:image/jpeg;base64,${record.image.data}`;
        toolDetailsImage.hidden = false;
      } else {
        toolDetailsImageNote.textContent = "This screenshot preview is no longer retained.";
        toolDetailsImageNote.hidden = false;
      }
    }
    toolDetails.showModal();
  });
  messages.append(button);
  scrollToLatest();
}

// Link to the installation instructions for this installed extension version.
async function initializeHelperLink() {
  const version = browser.runtime.getManifest().version;
  const repository = "https://github.com/chtisgit/firefox-tab-autopilot";
  const tag = `v${encodeURIComponent(version)}`;
  helperInstall.href = `${repository}/releases/tag/${tag}`;
  helperInstall.textContent = `Install helper for v${version}`;
  try {
    const { os } = await browser.runtime.getPlatformInfo();
    if (os === "linux" || os === "win") {
      const platform = os === "win" ? "windows" : "linux";
      helperInstall.href = `${repository}/blob/${tag}/installer/${platform}/README.md`;
    }
  } catch (_) {
    // The version-specific release page remains available as a fallback.
  }
}

// Connect a sidebar to its helper and handle streamed chat events.
function connect() {
  stopToolIndicator();
  clearTimeout(handshakeTimer);
  connection?.disconnect();
  lastSuccessfulTabId = undefined;
  connectionView.hidden = false;
  chatView.hidden = true;
  connectionIndicator.hidden = true;
  newChat.hidden = true;
  status.textContent = "Connecting to the local helper…";
  detail.textContent = "";
  reconnect.hidden = true;
  helperInstall.hidden = true;

  const port = browser.runtime.connect({ name: "tab-autopilot-helper" });
  connection = port;
  let protocolVerified = false;
  const fail = (reason, title = "Could not connect to the local helper.") => {
    if (connection !== port) return;
    clearTimeout(handshakeTimer);
    connection = null;
    try { port.disconnect(); } catch (_) {}
    if (turn) {
      approval.hidden = true;
      stopToolCountdown();
      cancelPageOperation?.();
      cancelPageOperation = null;
      stopToolIndicator();
      currentTool = null;
      toolPhase = null;
      toolQueue = [];
      const output = turn.output || addMessage("error", "The connection closed before Claude finished.");
      if (!turn.received) setMessageText(output, "The connection closed before Claude finished.", true);
      else { output.classList.add("error"); if (output.record) output.record.error = true; }
      turn = null;
      void saveConversation().catch(() => {});
    }
    resetRequestId = null;
    connectionView.hidden = false;
    chatView.hidden = true;
    connectionIndicator.hidden = true;
    newChat.hidden = true;
    updateComposer();
    status.textContent = title;
    detail.textContent = reason || "Install the helper, then try again.";
    reconnect.hidden = false;
    helperInstall.hidden = protocolVerified;
  };
  port.onMessage.addListener((event) => {
    if (connection !== port) return;
    if (event?.type === "pong" && event.id === "sidebar-handshake") {
      const reported = event.protocolVersion;
      if (!Number.isSafeInteger(reported) || reported <= 0 || reported !== protocolVersion) {
        const description = Number.isSafeInteger(reported) && reported > 0 ? String(reported) : "missing or invalid";
        const advice = Number.isSafeInteger(reported) && reported > protocolVersion ?
          "Update the extension or install the helper from the matching extension release." :
          "Follow the installer instructions for this extension version, then try again.";
        return fail(`${advice} (Extension protocol ${protocolVersion}, helper protocol ${description}.)`, "Incompatible local helper.");
      }
      protocolVerified = true;
      port.postMessage({ type: "open_chat", id: "sidebar-open", conversationId, create: !workspaceReady });
    } else if (event?.type === "open_chat_done" && event.id === "sidebar-open") {
      if (!protocolVerified) return fail("The helper did not complete protocol negotiation.", "Incompatible local helper.");
      if (hasClaudeSession && !event.resumed) return fail("The saved Claude session is missing. The conversation cannot be resumed.");
      hasClaudeSession = !!event.resumed;
      workspaceReady = true;
      void saveConversation().then(() => {
        if (connection !== port) return;
        clearTimeout(handshakeTimer);
        connectionView.hidden = true;
        chatView.hidden = false;
        connectionIndicator.hidden = false;
        newChat.hidden = false;
        updateComposer();
      }).catch((error) => fail(`Could not save conversation: ${error.message}`));
    } else if (event?.type === "open_chat_error" && event.id === "sidebar-open") {
      fail(event.error || "Could not reopen the conversation.");
    } else if (event?.type === "disconnected") {
      fail(event.error);
    } else if (resetRequestId && event?.id === resetRequestId && event.type === "new_chat_done") {
      conversationId = pendingConversationId;
      workspaceReady = true;
      conversationStarted = false;
      hasClaudeSession = false;
      lastSuccessfulTabId = undefined;
      targetTab = null;
      targetPending = true;
      targetRefresh++;
      history = [];
      messages.replaceChildren();
      messages.hidden = true;
      welcome.hidden = false;
      message.value = "";
      if (toolDetails.open) toolDetails.close();
      void browser.sessions.setWindowValue(sidebarWindowId, TARGET_WINDOW_KEY, "pending").then(() => saveConversation()).then(() => {
        if (connection !== port) return;
        if (event.previousId) port.postMessage({ type: "discard_chat", conversationId: event.previousId });
        pendingConversationId = null;
        resetRequestId = null;
        updateComposer();
        message.focus();
      }).catch((error) => fail(`Could not save the new conversation: ${error.message}`));
    } else if (resetRequestId && event?.id === resetRequestId && event.type === "new_chat_error") {
      resetRequestId = null;
      pendingConversationId = null;
      addMessage("error", event.error || "Could not start a new chat.");
      updateComposer();
    } else if (turn && event?.id === turn.id) {
      if (event.type === "tool_request") {
        toolQueue.push(event);
        void showNextTool();
      } else if (event.type === "tool_cancelled") {
        toolQueue = toolQueue.filter((request) => request.requestId !== event.requestId);
        if (currentTool?.requestId === event.requestId) {
          if (currentTool.name === "navigate" && currentTool.navigationDispatched) {
            addToolEntry(currentTool, false, "Navigation was cancelled and may continue in Firefox.", turn.tab?.url);
          }
          finishTool();
        }
      } else if (event.type === "chat_delta" && typeof event.text === "string") {
        if (turn.afterTool) {
          turn.output = addMessage("assistant", "");
          turn.markdown = "";
          turn.afterTool = false;
        }
        turn.received = true;
        turn.markdown += event.text;
        turn.output.record.text = turn.markdown;
        renderAssistant(turn.output, turn.markdown);
        scheduleSave();
        scrollToLatest();
      } else if (event.type === "chat_error") {
        approval.hidden = true;
        stopToolCountdown();
        cancelPageOperation?.();
        cancelPageOperation = null;
        stopToolIndicator();
        currentTool = null;
        toolPhase = null;
        toolQueue = [];
        if (turn.received) addMessage("error", event.error || "Claude Code failed.");
        else {
          const output = turn.output || addMessage("error", "");
          setMessageText(output, event.error || "Claude Code failed.", true);
        }
        turn = null;
        updateComposer();
        void saveConversation().catch(() => {});
      } else if (event.type === "chat_done") {
        approval.hidden = true;
        stopToolCountdown();
        cancelPageOperation?.();
        cancelPageOperation = null;
        stopToolIndicator();
        currentTool = null;
        toolPhase = null;
        toolQueue = [];
        if (!turn.received) {
          const output = turn.output || addMessage("assistant", "");
          setMessageText(output, "Claude returned an empty response.");
        }
        lastSuccessfulTabId = turn.selectedTabId;
        hasClaudeSession = true;
        turn = null;
        updateComposer();
        void saveConversation().catch(() => {});
      }
    }
  });
  port.onDisconnect.addListener(() => fail(port.error?.message || "Connection closed. Try again."));
  handshakeTimer = setTimeout(() => fail("The helper did not respond. Check its installation and try again."), 5000);
  port.postMessage({ type: "ping", id: "sidebar-handshake", protocolVersion });
}

// Update the displayed deadline locally; the helper sends only its expiry time.
function startToolCountdown(request) {
  stopToolCountdown();
  if (!Number.isSafeInteger(request.expiresAt) || request.expiresAt < 0) return;
  toolCountdown.hidden = false;
  const update = () => {
    const remaining = Math.max(0, request.expiresAt - Date.now());
    const seconds = Math.ceil(remaining / 1000);
    toolCountdownTime.textContent = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
    if (remaining > 0) toolCountdownTimer = setTimeout(update, Math.min(remaining, 1000));
    else { toolAllow.disabled = true; toolDeny.disabled = true; toolCountdownTimer = null; }
  };
  update();
}

// Stop the local display timer when the approval dialog closes or the turn ends.
function stopToolCountdown() {
  clearTimeout(toolCountdownTimer);
  toolCountdownTimer = null;
  toolCountdown.hidden = true;
}

// Return a tool outcome to the matching CLI turn; report failures explicitly.
function answerTool(request, ok, text, image = null) {
  if (turn?.id === request.id && currentTool === request) {
    if (!turn.received && turn.output?.textContent === "Thinking…") {
      turn.output.remove();
      history = history.filter((entry) => entry !== turn.output.record);
      turn.output = null;
    }
    const value = String(text);
    const bounded = value.length > 60000 ? value.slice(0, 60000) + "\n[Output truncated by the extension.]" : value;
    addToolEntry(request, ok, bounded, turn.tab?.url, null, image);
    turn.afterTool = true;
    connection.postMessage({ type: "tool_response", id: request.id, requestId: request.requestId, ok, text: bounded, ...(image ? { image } : {}) });
  }
}

function navigationDescription(args) {
  if (args.action === "goto") return `Go to ${args.url}`;
  if (args.action === "back") return "Go back";
  if (args.action === "forward") return "Go forward";
  return "Reload the page";
}

function navigationUrl(args) {
  if (!["goto", "back", "forward", "reload"].includes(args.action) ||
      Object.keys(args).some((key) => key !== "action" && key !== "url")) throw new Error("Invalid navigation request.");
  if (args.action !== "goto") {
    if ("url" in args) throw new Error("Only goto accepts a URL.");
    return null;
  }
  if (typeof args.url !== "string" || args.url.length > 10000 || !/^https?:\/\//i.test(args.url)) throw new Error("Navigation requires an absolute HTTP or HTTPS URL.");
  const url = new URL(args.url);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error("Navigation requires an HTTP or HTTPS URL.");
  return url.href;
}

// Display one pending tool request at a time, including the script being approved.
async function showNextTool() {
  if (currentTool || !toolQueue.length || !turn) return;
  const request = toolQueue.shift();
  currentTool = request;
  toolPhase = "Preparing page tool…";
  updateComposer();
  try {
    if (!turn.tab) throw new Error("The automation target is not an HTTP or HTTPS page.");
    const tab = await browser.tabs.get(turn.tab.id);
    if (currentTool !== request || turn?.id !== request.id) return;
    if (tab.windowId !== sidebarWindowId || targetTab?.id !== tab.id) throw new Error("The automation tab is no longer in this window.");
    if (!/^https?:\/\//i.test(tab.url || "")) throw new Error("The selected tab is not an HTTP or HTTPS page.");
    // Bind each request to the tab's current page, including after script navigation.
    turn.tab = { id: tab.id, url: tab.url };
    const args = request.arguments;
    if (!args || typeof args !== "object" || Array.isArray(args) ||
        (["page_overview", "take_screenshot"].includes(request.name) && (Object.keys(args).some((key) => key !== "selector") || (args.selector !== undefined && (typeof args.selector !== "string" || args.selector.length > 2048)))) ||
        (request.name === "execute_script" && (typeof args.code !== "string" || !args.code.trim() || args.code.length > 100000 ||
          Object.keys(args).some(key => key !== "code" && key !== "highlightSelectors") ||
          (args.highlightSelectors !== undefined && (!Array.isArray(args.highlightSelectors) || args.highlightSelectors.length > 10 ||
            args.highlightSelectors.some(selector => typeof selector !== "string" || !selector.trim() || selector.length > 2048))))) ||
        !["page_overview", "execute_script", "navigate", "take_screenshot"].includes(request.name)) throw new Error("Invalid browser tool request.");
    if (request.name === "navigate") navigationUrl(args);
    const frame = await browser.webNavigation.getFrame({ tabId: tab.id, frameId: 0 }).catch(() => null);
    if (currentTool !== request || turn?.id !== request.id) return;
    if (frame && frame.url === tab.url) request.documentId = frame.documentId;
    else if (request.name === "navigate" || request.name === "take_screenshot") throw new Error("The page changed while preparing the tool.");
    if (request.name === "take_screenshot") {
      request.needsCapturePermission = !await browser.permissions.contains(CAPTURE_PERMISSION);
      if (currentTool !== request || turn?.id !== request.id) return;
    }
    if (skipApproval.checked && !request.needsCapturePermission) {
      void executeTool(request, false);
      return;
    }
    toolDescription.textContent = request.name === "take_screenshot" ?
      `Claude wants to capture ${args.selector ? `the element matching ${args.selector}` : "the visible page"}. The image will be sent to Claude.${request.needsCapturePermission ? " Firefox requires optional access to all sites for tab capture." : ""}` :
      request.name === "navigate" ? `Claude wants to navigate. ${navigationDescription(args)}.` : request.name === "page_overview" ?
      `Claude wants an overview of ${args.selector ? `the element matching ${args.selector}` : "the page"}.` :
      "Claude wants to run this JavaScript in the page. It can read and modify the page.";
    toolUrl.textContent = tab.url;
    toolCode.hidden = request.name !== "execute_script";
    toolCode.textContent = request.name === "execute_script" ? args.code : "";
    if (request.name === "execute_script" && args.highlightSelectors?.length) toolDescription.textContent += ` Requested highlights: ${args.highlightSelectors.join(", ")}.`;
    toolAllow.disabled = false;
    toolDeny.disabled = false;
    approval.hidden = false;
    startToolCountdown(request);
    toolPhase = "Waiting for page approval…";
    updateComposer();
    toolDeny.focus();
  } catch (error) {
    if (currentTool === request) {
      answerTool(request, false, error.message);
      currentTool = null;
      toolPhase = null;
      updateComposer();
      void showNextTool();
    }
  }
}

// Finish the current approval and show any subsequent request.
function finishTool() {
  stopToolCountdown();
  cancelPageOperation?.();
  cancelPageOperation = null;
  approval.hidden = true;
  if (turn && (turn.indicatorHidden || turn.indicatorSelectors?.length)) {
    turn.indicatorHidden = false;
    turn.indicatorSelectors = [];
    void updateTurnIndicator(turn);
  }
  currentTool = null;
  toolPhase = null;
  updateComposer();
  void showNextTool();
}

toolDeny.addEventListener("click", () => {
  if (!currentTool) return;
  answerTool(currentTool, false, "The user denied page access.");
  finishTool();
});

// A tab port ties the working indicator to the current Claude turn and document.
function stopToolIndicator() {
  const operation = toolIndicator;
  toolIndicator = null;
  clearInterval(indicatorHeartbeat);
  indicatorHeartbeat = null;
  if (!operation) return;
  operation.pending?.resolve(false);
  try { operation.port?.disconnect(); } catch (_) {}
}

async function connectTurnIndicator(operation) {
  const tabId = operation.tabId;
  const current = await browser.tabs.get(tabId);
  const frame = await browser.webNavigation.getFrame({ tabId, frameId: 0 });
  if (toolIndicator !== operation || turn !== operation.owner || current.windowId !== sidebarWindowId ||
      targetTab?.id !== tabId || current.status === "loading" || !/^https?:\/\//i.test(current.url || "") || !frame || frame.url !== current.url) return null;
  await browser.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["page-indicator.js"] });
  if (toolIndicator !== operation || turn !== operation.owner) return null;
  const after = await browser.webNavigation.getFrame({ tabId, frameId: 0 });
  if (toolIndicator !== operation || turn !== operation.owner || !after || after.url !== frame.url ||
      (frame.documentId && after.documentId !== frame.documentId)) return null;
  const port = browser.tabs.connect(tabId, { name: "tab-autopilot-indicator", ...(frame.documentId ? { documentId: frame.documentId } : { frameId: 0 }) });
  operation.port = port;
  port.onDisconnect.addListener(() => { if (toolIndicator === operation) stopToolIndicator(); });
  port.onMessage.addListener((message) => {
    if (operation.pending && message?.sequence === operation.pending.sequence) {
      operation.pending.resolve(message.ok ? { visibleHighlights: message.visibleHighlights === true } : false);
    }
  });
  // Renew the content-side failsafe without recreating the border or outlines.
  indicatorHeartbeat = setInterval(() => {
    if (toolIndicator !== operation || turn !== operation.owner) return;
    try { port.postMessage({ renew: true }); } catch (_) { stopToolIndicator(); }
  }, 30000);
  return port;
}

async function updateTurnIndicator(owner) {
  if (turn !== owner || !owner?.tab || !owner.indicatorStarted) return false;
  if (owner.indicatorHidden && !toolIndicator) return false;
  if (toolIndicator?.owner !== owner) {
    stopToolIndicator();
    const operation = { owner, tabId: owner.tab.id, port: null, sequence: 0, pending: null };
    toolIndicator = operation;
    operation.ready = connectTurnIndicator(operation).catch(() => null);
  }
  const operation = toolIndicator;
  const sequence = ++operation.sequence;
  let timer;
  const acknowledgement = (async () => {
    const port = await operation.ready;
    if (!port || toolIndicator !== operation || turn !== owner || sequence !== operation.sequence) return false;
    operation.pending?.resolve(false);
    return new Promise((resolve) => {
      operation.pending = { sequence, resolve };
      try { port.postMessage({ sequence, state: owner.indicatorHidden ? "hidden" : "running", selectors: owner.indicatorSelectors || [] }); }
      catch (_) { resolve(false); }
    });
  })();
  const result = await Promise.race([acknowledgement, new Promise(resolve => { timer = setTimeout(() => resolve(false), 750); })]);
  clearTimeout(timer);
  if (toolIndicator === operation && sequence === operation.sequence) {
    operation.pending = null;
    if (!result) stopToolIndicator();
  }
  return result;
}

// Stop waiting when navigation replaces the page or a browser operation never completes.
async function runPageOperation(tabId, operation, timeoutMessage = "The page tool did not finish within 30 seconds. Its script may still be running in the page.") {
  let timer;
  let rejectWait;
  const interrupted = new Promise((resolve, reject) => {
    rejectWait = reject;
    timer = setTimeout(() => reject(new Error(timeoutMessage)), PAGE_TOOL_TIMEOUT_MS);
  });
  const onUpdated = (id, change) => {
    if (id === tabId && (change.status === "loading" || change.url)) rejectWait(new Error("The page navigated before the tool returned. Its result is unavailable; inspect the current page before continuing."));
  };
  const onRemoved = (id) => { if (id === tabId) rejectWait(new Error("The automation tab closed before the tool returned.")); };
  const onDetached = (id) => { if (id === tabId) rejectWait(new Error("The automation tab moved to another window before the tool returned.")); };
  const cancel = () => rejectWait(new Error("The page tool request was cancelled."));
  cancelPageOperation = cancel;
  browser.tabs.onUpdated.addListener(onUpdated);
  browser.tabs.onRemoved.addListener(onRemoved);
  browser.tabs.onDetached.addListener(onDetached);
  try { return await Promise.race([Promise.resolve().then(operation), interrupted]); }
  finally {
    clearTimeout(timer);
    browser.tabs.onUpdated.removeListener(onUpdated);
    browser.tabs.onRemoved.removeListener(onRemoved);
    browser.tabs.onDetached.removeListener(onDetached);
    if (cancelPageOperation === cancel) cancelPageOperation = null;
  }
}

// Navigation has its own lifecycle because replacing a document is the requested action.
async function runNavigation(tab, request) {
  const args = request.arguments;
  const destination = navigationUrl(args);
  const api = browser.webNavigation;
  const historyAction = args.action === "back" || args.action === "forward";
  let started = false;
  let observed = false;
  let historyStartTimer;
  let pendingUrl = null;
  let redirected = false;
  let duplicateStart = false;
  let committed = null;
  let dispatched = false;
  let interrupted = false;
  let resolveNavigation;
  let rejectNavigation;
  const completed = new Promise((resolve) => { resolveNavigation = resolve; });
  const failure = new Promise((_, reject) => { rejectNavigation = reject; });
  const abort = (error) => { interrupted = true; rejectNavigation(error); };
  const matches = (event) => dispatched && event.tabId === tab.id && event.frameId === 0;
  const competing = () => abort(new Error("Another navigation interrupted the requested navigation. Inspect the current page before continuing."));
  const before = (event) => {
    if (!matches(event)) return;
    observed = true;
    clearTimeout(historyStartTimer);
    if (committed || (!started && destination && event.url !== destination)) return competing();
    if (started && event.url !== pendingUrl) redirected = true;
    if (started && event.url === pendingUrl) duplicateStart = true;
    started = true;
    pendingUrl = event.url;
  };
  const commit = (event) => {
    if (!matches(event)) return;
    if (committed || !started ||
        (historyAction && event.transitionQualifiers && !event.transitionQualifiers.includes("forward_back")) ||
        (args.action === "reload" && !redirected && event.transitionType && event.transitionType !== "reload") ||
        (redirected && !event.transitionQualifiers?.some((qualifier) => qualifier === "server_redirect" || qualifier === "client_redirect"))) return competing();
    committed = event;
  };
  const sameDocument = (event) => {
    if (!matches(event)) return;
    observed = true;
    clearTimeout(historyStartTimer);
    if (committed) {
      // A newly loaded document can update its history before all resources finish.
      if (committed.documentId && event.documentId && committed.documentId !== event.documentId) return competing();
      return;
    }
    if (args.action === "reload" || (destination && event.url !== destination) ||
        (historyAction && event.transitionQualifiers && !event.transitionQualifiers.includes("forward_back")) ||
        (request.documentId && event.documentId && request.documentId !== event.documentId)) return competing();
    resolveNavigation(event);
  };
  const complete = (event) => {
    if (!matches(event) || !committed) return;
    if (committed.documentId && event.documentId ? committed.documentId !== event.documentId : committed.url !== event.url) return competing();
    resolveNavigation(event);
  };
  const failed = (event) => {
    if (!matches(event) || !started) return;
    // Firefox reports an aborted channel for the old URL when a redirect starts.
    if (!committed && ((redirected && event.url !== pendingUrl) ||
        (duplicateStart && /NS_BINDING_ABORTED|2152398850/.test(event.error || "") && event.documentId === request.documentId))) return;
    abort(new Error(`Navigation failed: ${event.error || "Unknown browser error"}`));
  };
  const removed = (id) => { if (id === tab.id) abort(new Error("The automation tab closed during navigation.")); };
  const detached = (id) => { if (id === tab.id) abort(new Error("The automation tab moved during navigation.")); };
  const cancel = () => abort(new Error("Navigation was cancelled and may continue in Firefox."));
  const listeners = [
    [api.onBeforeNavigate, before], [api.onCommitted, commit], [api.onCompleted, complete],
    [api.onErrorOccurred, failed], [api.onHistoryStateUpdated, sameDocument], [api.onReferenceFragmentUpdated, sameDocument],
    [browser.tabs.onRemoved, removed], [browser.tabs.onDetached, detached],
  ];
  const timeout = Math.min(PAGE_TOOL_TIMEOUT_MS, Math.max(0, (request.expiresAt || Infinity) - Date.now()));
  const timer = setTimeout(() => abort(new Error("Navigation timed out and may continue in Firefox.")), timeout);
  cancelPageOperation = cancel;
  try {
    for (const [event, listener] of listeners) event.addListener(listener);
    const action = async () => {
      const current = await browser.tabs.get(tab.id);
      const frame = await api.getFrame({ tabId: tab.id, frameId: 0 });
      if (interrupted || currentTool !== request || turn?.id !== request.id) throw new Error("Navigation was cancelled.");
      if (current.windowId !== sidebarWindowId || current.url !== tab.url || !frame || frame.url !== tab.url ||
          (request.documentId && frame.documentId !== request.documentId)) throw new Error("The page changed before navigation.");
      if (request.expiresAt && Date.now() >= request.expiresAt) throw new Error("The navigation request expired.");
      if (args.action === "goto" && destination === current.url && current.status === "complete") {
        resolveNavigation(frame);
        return;
      }
      dispatched = true;
      request.navigationDispatched = true;
      if (args.action === "goto") await browser.tabs.update(tab.id, { url: destination });
      else if (args.action === "back") await browser.tabs.goBack(tab.id);
      else if (args.action === "forward") await browser.tabs.goForward(tab.id);
      else await browser.tabs.reload(tab.id);
      // Firefox resolves goBack/goForward even when no history entry exists.
      // A real navigation emits a start or same-document event soon after dispatch.
      if (historyAction && !observed && !interrupted) {
        historyStartTimer = setTimeout(() => abort(new Error("Firefox did not start a history navigation. There may be no history entry, or navigation may still occur.")), 2000);
      }
    };
    const [, finished] = await Promise.race([Promise.all([action(), completed]), failure]);
    const current = await browser.tabs.get(tab.id);
    const frame = await api.getFrame({ tabId: tab.id, frameId: 0 });
    if (interrupted || !frame || (finished.documentId && frame.documentId !== finished.documentId) ||
        (!finished.documentId && frame.url !== finished.url)) throw new Error("The page changed after navigation. Inspect the current page before continuing.");
    if (current.windowId !== sidebarWindowId || targetTab?.id !== tab.id) throw new Error("The automation tab moved during navigation.");
    return { status: "complete", url: (current.url || "").slice(0, 10000), title: (current.title || "").slice(0, 2000) };
  } finally {
    clearTimeout(timer);
    clearTimeout(historyStartTimer);
    for (const [event, listener] of listeners) event.removeListener(listener);
    if (cancelPageOperation === cancel) cancelPageOperation = null;
  }
}

// Calculate the capture rectangle in the isolated page world, in page-relative CSS pixels.
function screenshotGeometry(selector) {
  globalThis.tabAutopilotIndicators?.hideAll();
  const size = { width: window.innerWidth, height: window.innerHeight, pixelRatio: window.devicePixelRatio || 1 };
  if (selector == null) return size;
  let elements;
  try { elements = document.querySelectorAll(selector); }
  catch (_) { throw new Error("Invalid CSS selector for screenshot."); }
  if (!elements.length) throw new Error("No element matches the screenshot selector.");
  if (elements.length !== 1) throw new Error("The screenshot selector matches multiple elements.");
  const style = getComputedStyle(elements[0]);
  if (style.visibility !== "visible" || style.display === "none") throw new Error("The screenshot element is hidden.");
  const rect = elements[0].getBoundingClientRect();
  const x = Math.max(0, Math.floor(rect.left + window.scrollX));
  const y = Math.max(0, Math.floor(rect.top + window.scrollY));
  const right = Math.min(document.documentElement.scrollWidth, Math.ceil(rect.right + window.scrollX));
  const bottom = Math.min(document.documentElement.scrollHeight, Math.ceil(rect.bottom + window.scrollY));
  if (right <= x || bottom <= y) throw new Error("The screenshot element has no visible capture area.");
  return { width: right - x, height: bottom - y, pixelRatio: size.pixelRatio, rect: { x, y, width: right - x, height: bottom - y } };
}

async function captureScreenshot(tab, request) {
  const verifyPage = async () => {
    const current = await browser.tabs.get(tab.id);
    const frame = await browser.webNavigation.getFrame({ tabId: tab.id, frameId: 0 });
    if (currentTool !== request || turn?.id !== request.id) throw new Error("Screenshot was cancelled.");
    if (request.expiresAt && Date.now() >= request.expiresAt) throw new Error("Screenshot request expired.");
    if (current.windowId !== sidebarWindowId || targetTab?.id !== tab.id || current.url !== tab.url ||
        !frame || frame.url !== tab.url || (request.documentId && frame.documentId !== request.documentId)) {
      throw new Error("The page changed before the screenshot completed.");
    }
  };
  return runPageOperation(tab.id, async () => {
    await verifyPage();
    const [measurement] = await browser.scripting.executeScript({ target: { tabId: tab.id }, args: [request.arguments.selector ?? null], func: screenshotGeometry });
    if (!measurement || measurement.error) throw new Error(String(measurement?.error || "Could not measure the screenshot area."));
    const geometry = measurement.result;
    if (!geometry || !Number.isFinite(geometry.width) || geometry.width <= 0 ||
        !Number.isFinite(geometry.height) || geometry.height <= 0 ||
        !Number.isFinite(geometry.pixelRatio) || geometry.pixelRatio <= 0) throw new Error("The screenshot area is invalid.");
    let scale = Math.min(geometry.pixelRatio, 1600 / Math.max(geometry.width, geometry.height));
    let quality = 85;
    for (let attempt = 0; attempt < 6; attempt++) {
      await verifyPage();
      const options = { format: "jpeg", quality, scale, ...(geometry.rect ? { rect: geometry.rect } : {}) };
      const dataUrl = await browser.tabs.captureTab(tab.id, options);
      await verifyPage();
      const prefix = "data:image/jpeg;base64,";
      if (typeof dataUrl !== "string" || !dataUrl.startsWith(prefix)) throw new Error("Firefox did not return a JPEG screenshot.");
      const data = dataUrl.slice(prefix.length);
      if (data.length <= MAX_IMAGE_BASE64) {
        const preview = new Image();
        preview.src = dataUrl;
        await preview.decode();
        const image = { mimeType: "image/jpeg", data, width: preview.naturalWidth, height: preview.naturalHeight };
        await verifyPage();
        if (validImage(image)) return image;
      }
      scale *= 0.75;
      quality = Math.max(40, quality - 10);
    }
    throw new Error("The screenshot could not fit within the image transfer limit.");
  }, "The screenshot did not finish within 30 seconds.");
}

// Run a validated tool request and report its result to Claude.
async function executeTool(request, mayRequestPermission) {
  if (!request || !turn?.tab || currentTool !== request) return;
  const tab = turn.tab;
  toolAllow.disabled = toolDeny.disabled = true;
  toolPhase = "Running page tool…";
  updateComposer();
  try {
    if (request.expiresAt && Date.now() >= request.expiresAt) throw new Error("The tool request expired.");
    if (request.name === "take_screenshot" && request.needsCapturePermission) {
      if (!mayRequestPermission || !await browser.permissions.request(CAPTURE_PERMISSION)) throw new Error("Firefox screenshot permission was not granted.");
    }
    if (request.name === "execute_script") {
      // Firefox exposes this optional API only after the user has granted it.
      if (!browser.userScripts?.execute) {
        if (!mayRequestPermission) throw new Error("Firefox user-script permission is not available. Enable the toggle again to grant it.");
        const granted = await browser.permissions.request({ permissions: ["userScripts"] });
        if (!granted) throw new Error("Firefox user-script permission was not granted.");
      }
      if (!browser.userScripts?.execute) throw new Error("Script execution requires Firefox 153 or later.");
    }
    if (currentTool !== request || turn?.id !== request.id) return;
    const current = await browser.tabs.get(tab.id);
    if (currentTool !== request || turn?.id !== request.id) return;
    if (current.windowId !== sidebarWindowId || targetTab?.id !== tab.id || current.url !== tab.url) throw new Error("The selected tab navigated or moved before the operation was approved.");
    if (request.expiresAt && Date.now() >= request.expiresAt) throw new Error("The tool request expired.");
    if (request.name === "take_screenshot") {
      turn.indicatorHidden = true;
      await updateTurnIndicator(turn);
      if (currentTool !== request || turn?.id !== request.id) return;
      const image = await captureScreenshot(tab, request);
      answerTool(request, true, JSON.stringify({ width: image.width, height: image.height, mimeType: image.mimeType }), image);
      return;
    }
    if (request.name === "execute_script" && request.arguments.highlightSelectors?.length) {
      turn.indicatorSelectors = request.arguments.highlightSelectors;
      const feedback = await updateTurnIndicator(turn);
      if (feedback?.visibleHighlights && currentTool === request) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    if (currentTool !== request || turn?.id !== request.id) return;
    const verified = await browser.tabs.get(tab.id);
    const frame = request.documentId ? await browser.webNavigation.getFrame({ tabId: tab.id, frameId: 0 }) : null;
    if (currentTool !== request || turn?.id !== request.id) return;
    if (verified.url !== tab.url || verified.windowId !== sidebarWindowId || targetTab?.id !== tab.id ||
        (request.documentId && (frame?.documentId !== request.documentId || frame.url !== tab.url))) throw new Error("The page changed before the operation.");
    if (request.expiresAt && Date.now() >= request.expiresAt) throw new Error("The tool request expired.");
    if (request.name === "navigate") {
      const result = await runNavigation(tab, request);
      answerTool(request, true, JSON.stringify(result));
      return;
    }
    let result;
    if (request.name === "page_overview") {
      // Summarize the page in the tab's isolated content context.
      result = await runPageOperation(tab.id, () => browser.scripting.executeScript({ target: { tabId: tab.id }, args: [request.arguments.selector || null], func: window.pageOverview }));
    } else {
      // Firefox 153 userScripts.execute runs supplied source and returns its value.
      const code = `(async () => {
        const logs = [];
        const capturedConsole = Object.create(console);
        for (const level of ["log", "info", "warn", "error", "debug"]) {
          capturedConsole[level] = (...args) => {
            if (logs.length >= 50) return;
            logs.push({ level, text: args.map((arg) => {
              try { return (typeof arg === "string" ? arg : JSON.stringify(arg) ?? String(arg)).slice(0, 2000); }
              catch { return String(arg).slice(0, 2000); }
            }).join(" ") });
          };
        }
        try {
          const value = await (async function (console) {\n${request.arguments.code}\n})(capturedConsole);
          return JSON.stringify({ result: value === undefined ? null : value, logs });
        } catch (error) { return JSON.stringify({ error: String(error), logs }); }
      })()`;
      result = await runPageOperation(tab.id, () => browser.userScripts.execute({ target: { tabId: tab.id }, world: "MAIN", js: [{ code }] }));
    }
    if (!result?.length) throw new Error("No result was returned from the page.");
    if (result[0].error) throw new Error(String(result[0].error));
    let value = result[0].result;
    if (request.name === "execute_script" && typeof value === "string") {
      try { const parsed = JSON.parse(value); if (parsed.error) throw new Error(parsed.error); value = parsed; }
      catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    }
    answerTool(request, true, request.name === "page_overview" && typeof value === "string" ? value : JSON.stringify(value === undefined ? null : value));
  } catch (error) {
    if (request.name === "navigate") {
      const current = await browser.tabs.get(tab.id).catch(() => null);
      answerTool(request, false, JSON.stringify({ status: "failed", error: error.message || String(error), url: current?.url?.slice(0, 10000), title: current?.title?.slice(0, 2000) }));
    } else answerTool(request, false, error.message || String(error));
  } finally {
    if (currentTool === request) finishTool();
  }
}

// A manual approval can request Firefox's optional permission as a user gesture.
toolAllow.addEventListener("click", () => { void executeTool(currentTool, true); });

// Enabling automatic approval grants the optional permission once, if needed.
skipApproval.addEventListener("change", async () => {
  permissionNote.hidden = true;
  if (!skipApproval.checked || browser.userScripts?.execute) return;
  skipApproval.checked = false;
  skipApproval.disabled = true;
  try {
    const granted = await browser.permissions.request({ permissions: ["userScripts"] });
    if (!granted || !browser.userScripts?.execute) throw new Error("Firefox user-script permission was not granted.");
    skipApproval.checked = true;
  } catch (error) {
    permissionNote.textContent = error.message || String(error);
    permissionNote.hidden = false;
  } finally {
    skipApproval.disabled = false;
  }
});

// Split text into bounded frames without splitting Unicode surrogate pairs.
function sendPrompt(port, id, prompt, selectedModel, selectedEffort, bytes) {
  port.postMessage({ type: "chat_start", id, model: selectedModel, effort: selectedEffort, bytes });
  let index = 0;
  for (let offset = 0; offset < prompt.length;) {
    let end = Math.min(offset + CHUNK_UNITS, prompt.length);
    const last = prompt.charCodeAt(end - 1);
    const next = prompt.charCodeAt(end);
    if (end < prompt.length && last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end--;
    port.postMessage({ type: "chat_chunk", id, index: index++, text: prompt.slice(offset, end) });
    offset = end;
  }
  port.postMessage({ type: "chat_end", id, chunks: index });
}

// Bound tab metadata while marking values that were shortened.
function shortenTabField(value, limit) {
  if (typeof value !== "string") return null;
  const characters = Array.from(value);
  return characters.length > limit ? characters.slice(0, limit - 3).join("") + "..." : value;
}

// Send the draft and selected settings to the helper as a single CLI turn.
composer.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prompt = message.value.trim();
  if (!prompt || turn || resetRequestId || changingTarget || switchDialog.open || !(targetPending ? activeTab : targetTab) || !connection || chatView.hidden) return;
  const bytes = new TextEncoder().encode(prompt).byteLength;
  if (bytes > MAX_PROMPT_BYTES) {
    addMessage("error", "Message is too large. The current limit is 16 MiB of UTF-8 text.");
    return;
  }
  const id = crypto.randomUUID();
  const selectedModel = model.value;
  const selectedEffort = effort.value;
  addMessage("user", prompt);
  const output = addMessage("assistant", "Thinking…");
  turn = { id, output, received: false, markdown: "", tab: null };
  const thisTurn = turn;
  const choosingInitialTarget = targetPending;
  message.value = "";
  updateComposer();
  try {
    // The first prompt picks the current tab; later prompts keep the chosen target.
    const tab = choosingInitialTarget ? (await browser.tabs.query({ active: true, windowId: sidebarWindowId }))[0] : await browser.tabs.get(targetTab.id);
    if (turn !== thisTurn) return;
    if (!tab) throw new Error("No active tab is available. Choose a tab and try again.");
    if (tab.windowId !== sidebarWindowId) throw new Error("The automation tab is no longer in this window. Choose another tab.");
    if (choosingInitialTarget) {
      const marker = crypto.randomUUID();
      await browser.sessions.setTabValue(tab.id, TARGET_TAB_KEY, marker);
      await browser.sessions.setWindowValue(sidebarWindowId, TARGET_WINDOW_KEY, marker);
      if (turn !== thisTurn) return;
      targetRefresh++;
      targetPending = false;
      targetTab = tab;
      void refreshTarget().catch(console.error);
    }
    if (tab?.id != null && /^https?:\/\//i.test(tab.url || "")) thisTurn.tab = { id: tab.id, url: tab.url };
    thisTurn.selectedTabId = tab?.id ?? null;
    // Include page metadata on the first successful turn and after a tab switch.
    let outgoingPrompt = prompt;
    if (thisTurn.selectedTabId !== lastSuccessfulTabId) {
      const metadata = { tabId: thisTurn.selectedTabId, title: shortenTabField(tab?.title, 50), url: shortenTabField(tab?.url, 150) };
      outgoingPrompt += `\n\n[Automation tab: ${JSON.stringify(metadata)}]`;
    }
    const outgoingBytes = new TextEncoder().encode(outgoingPrompt).byteLength;
    if (outgoingBytes > MAX_PROMPT_BYTES) throw new Error("Message and tab information exceed the 16 MiB limit.");
    conversationStarted = true;
    // Save the transcript and settings before the helper starts the turn.
    await saveConversation();
    if (turn !== thisTurn) return;
    sendPrompt(connection, id, outgoingPrompt, selectedModel, selectedEffort, outgoingBytes);
    thisTurn.indicatorStarted = true;
    void updateTurnIndicator(thisTurn);
    updateComposer();
  } catch (error) {
    try { connection.postMessage({ type: "chat_cancel", id }); } catch (_) {}
    if (choosingInitialTarget) {
      targetTab = null;
      targetPending = true;
      void browser.sessions.setWindowValue(sidebarWindowId, TARGET_WINDOW_KEY, "pending").catch(console.error);
    }
    message.value = prompt;
    setMessageText(output, `Could not send message: ${error.message}`, true);
    stopToolIndicator();
    turn = null;
    updateComposer();
    void saveConversation().catch(() => {});
  }
});
// Reset the helper first so the visible chat only clears after it succeeds.
newChat.addEventListener("click", () => {
  if (turn || resetRequestId || !connection || chatView.hidden) return;
  resetRequestId = crypto.randomUUID();
  pendingConversationId = crypto.randomUUID();
  updateComposer();
  try {
    connection.postMessage({ type: "new_chat", id: resetRequestId, conversationId: pendingConversationId });
  } catch (error) {
    resetRequestId = null;
    pendingConversationId = null;
    addMessage("error", `Could not start a new chat: ${error.message}`);
    updateComposer();
  }
});
// Submit with Ctrl+Enter while leaving Enter available for multiline drafts.
message.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.ctrlKey && !event.isComposing && !event.repeat) {
    event.preventDefault();
    if (!send.disabled) composer.requestSubmit(send);
  }
});
message.addEventListener("input", updateComposer);
reconnect.addEventListener("click", connect);

// Restore the conversation assigned to this Firefox window, or create a new one.
async function initializeConversation() {
  helperInstall.hidden = true;
  try {
    // The bundled version belongs to this extension, not to the installed helper.
    const response = await fetch(browser.runtime.getURL("native-host/protocol-version.json"));
    if (!response.ok) throw new Error("Version file is missing.");
    const versionData = await response.json();
    if (!Number.isSafeInteger(versionData?.version) || versionData.version <= 0) throw new Error("Version file is invalid.");
    protocolVersion = versionData.version;
  } catch (error) {
    status.textContent = "Extension installation is invalid.";
    detail.textContent = `Could not read the extension protocol version. Reinstall the extension from a complete release package. ${error.message || error}`;
    reconnect.hidden = true;
    return;
  }
  try {
    const currentWindow = await browser.windows.getCurrent();
    sidebarWindowId = currentWindow.id;
    await initializeTarget();
    let windowKey = await browser.sessions.getWindowValue(currentWindow.id, "tab-autopilot-conversation-key");
    if (typeof windowKey !== "string" || !/^[0-9a-f-]{36}$/i.test(windowKey)) {
      windowKey = crypto.randomUUID();
      await browser.sessions.setWindowValue(currentWindow.id, "tab-autopilot-conversation-key", windowKey);
    }
    conversationKey = `conversation:${windowKey}`;
    const stored = (await browser.storage.local.get(conversationKey))[conversationKey];
    if (stored) {
      if (stored.version !== 1 || typeof stored.conversationId !== "string" || !/^[0-9a-f-]{36}$/i.test(stored.conversationId) || !Array.isArray(stored.history)) throw new Error("Saved conversation is invalid.");
      conversationId = stored.conversationId;
      workspaceReady = !!stored.workspaceReady;
      conversationStarted = !!stored.conversationStarted;
      hasClaudeSession = !!stored.hasClaudeSession;
      if (["sonnet", "opus", "haiku"].includes(stored.model)) model.value = stored.model;
      if (["low", "medium", "high", "xhigh", "max"].includes(stored.effort)) effort.value = stored.effort;
      history = stored.history;
      limitScreenshots(history);
      for (const entry of history) {
        if (["user", "assistant", "error"].includes(entry.kind) && typeof entry.text === "string") addMessage(entry.kind, entry.text, entry);
        else if (entry.kind === "tool" && entry.request && typeof entry.result === "string") addToolEntry(entry.request, !!entry.ok, entry.result, entry.pageUrl, entry);
      }
      if (stored.interrupted) addMessage("error", "The previous response was interrupted when the sidebar closed.");
    } else {
      conversationId = crypto.randomUUID();
    }
    await saveConversation();
    connect();
  } catch (error) {
    status.textContent = "Could not restore the conversation.";
    detail.textContent = error.message || String(error);
    reconnect.hidden = true;
  }
}
toolDetails.addEventListener("close", () => { toolDetailsImage.hidden = true; toolDetailsImage.removeAttribute("src"); });
window.addEventListener("pagehide", stopToolIndicator);
void initializeHelperLink();
void initializeConversation();
