const status = document.querySelector("#status");
const detail = document.querySelector("#detail");
const reconnect = document.querySelector("#reconnect");
const connectionView = document.querySelector("#connection-view");
const chatView = document.querySelector("#chat-view");
const connectionIndicator = document.querySelector("#connection-indicator");
const newChat = document.querySelector("#new-chat");
const composer = document.querySelector(".composer");
const message = document.querySelector("#message");
const send = document.querySelector("#send");
const model = document.querySelector("#model");
const effort = document.querySelector("#effort");
const skipApproval = document.querySelector("#skip-approval");
const permissionNote = document.querySelector("#permission-note");
const welcome = document.querySelector("#chat-welcome");
const messages = document.querySelector("#messages");
const generationStatus = document.querySelector("#generation-status");
const generationLabel = document.querySelector("#generation-label");
const approval = document.querySelector("#tool-approval");
const toolDescription = document.querySelector("#tool-description");
const toolUrl = document.querySelector("#tool-url");
const toolCode = document.querySelector("#tool-code");
const toolAllow = document.querySelector("#tool-allow");
const toolDeny = document.querySelector("#tool-deny");
const toolDetails = document.querySelector("#tool-details");
const toolDetailsTitle = document.querySelector("#tool-details-title");
const toolDetailsUrl = document.querySelector("#tool-details-url");
const toolDetailsOperationLabel = document.querySelector("#tool-details-operation-label");
const toolDetailsOperation = document.querySelector("#tool-details-operation");
const toolDetailsOutcome = document.querySelector("#tool-details-outcome");
const toolDetailsOutput = document.querySelector("#tool-details-output");
let toolQueue = [];
let currentTool = null;
let connection;
let handshakeTimer;
let turn = null;
let conversationStarted = false;
let resetRequestId = null;
let scrollScheduled = false;
const MAX_PROMPT_BYTES = 16 * 1024 * 1024;
const CHUNK_UNITS = 32 * 1024;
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
  if (turn) generationLabel.textContent = currentTool ? "Waiting for page approval…" : "Claude is generating…";
  const busy = !!turn || !!resetRequestId;
  send.disabled = busy || !message.value.trim();
  model.disabled = effort.disabled = conversationStarted || busy;
  newChat.disabled = busy || chatView.hidden;
  message.disabled = !!resetRequestId;
  if (wasGenerating !== !!turn) scrollToLatest();
}

// Add plain text to the conversation without interpreting model output as HTML.
function addMessage(kind, text) {
  welcome.hidden = true;
  messages.hidden = false;
  const element = document.createElement("div");
  element.className = `chat-message ${kind}`;
  element.textContent = text;
  messages.append(element);
  scrollToLatest();
  return element;
}

// Add a clickable record of a page operation and its outcome to the chat.
function addToolEntry(request, ok, result, pageUrl) {
  const isScript = request.name === "execute_script";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool-entry";
  const label = isScript ? "ran a script" : "viewed the page overview";
  button.textContent = ok ? `🔧 Claude ${label}.` : `🔧 Claude's ${isScript ? "script" : "page overview"} did not complete.`;
  button.addEventListener("click", () => {
    toolDetailsTitle.textContent = isScript ? "Script execution" : "Page overview";
    toolDetailsUrl.textContent = pageUrl || "No page selected";
    toolDetailsOperationLabel.textContent = isScript ? "Script" : "Overview scope";
    toolDetailsOperation.textContent = isScript ? (request.arguments?.code || "No script provided") :
      (request.arguments?.selector ? `CSS selector: ${request.arguments.selector}` : "Whole page");
    toolDetailsOutcome.textContent = ok ? "Completed" : "Not completed";
    // Format complete JSON for readability; truncated output and errors stay as sent.
    try { toolDetailsOutput.textContent = JSON.stringify(JSON.parse(result), null, 2); }
    catch (_) { toolDetailsOutput.textContent = result; }
    toolDetails.showModal();
  });
  messages.append(button);
  scrollToLatest();
}

// Connect a sidebar to its helper and handle streamed chat events.
function connect() {
  clearTimeout(handshakeTimer);
  connection?.disconnect();
  connectionView.hidden = false;
  chatView.hidden = true;
  connectionIndicator.hidden = true;
  newChat.hidden = true;
  status.textContent = "Connecting to the local helper…";
  detail.textContent = "";
  reconnect.hidden = true;

  const port = browser.runtime.connect({ name: "claude-helper" });
  connection = port;
  const fail = (reason) => {
    if (connection !== port) return;
    clearTimeout(handshakeTimer);
    if (turn) {
      approval.hidden = true;
      currentTool = null;
      toolQueue = [];
      const output = turn.output || addMessage("error", "The connection closed before Claude finished.");
      if (!turn.received) output.textContent = "The connection closed before Claude finished.";
      output.classList.add("error");
      turn = null;
    }
    resetRequestId = null;
    connectionView.hidden = false;
    chatView.hidden = true;
    connectionIndicator.hidden = true;
    newChat.hidden = true;
    updateComposer();
    status.textContent = "Could not connect to the local helper.";
    detail.textContent = reason || "Install the helper, then try again.";
    reconnect.hidden = false;
  };
  port.onMessage.addListener((event) => {
    if (connection !== port) return;
    if (event?.type === "pong" && event.id === "sidebar-handshake") {
      clearTimeout(handshakeTimer);
      connectionView.hidden = true;
      chatView.hidden = false;
      connectionIndicator.hidden = false;
      newChat.hidden = false;
      updateComposer();
    } else if (event?.type === "disconnected") {
      fail(event.error);
    } else if (resetRequestId && event?.id === resetRequestId && event.type === "new_chat_done") {
      resetRequestId = null;
      conversationStarted = false;
      messages.replaceChildren();
      messages.hidden = true;
      welcome.hidden = false;
      message.value = "";
      if (toolDetails.open) toolDetails.close();
      updateComposer();
      message.focus();
    } else if (resetRequestId && event?.id === resetRequestId && event.type === "new_chat_error") {
      resetRequestId = null;
      addMessage("error", event.error || "Could not start a new chat.");
      updateComposer();
    } else if (turn && event?.id === turn.id) {
      if (event.type === "tool_request") {
        toolQueue.push(event);
        void showNextTool();
      } else if (event.type === "chat_delta" && typeof event.text === "string") {
        if (turn.afterTool) {
          turn.output = addMessage("assistant", "");
          turn.markdown = "";
          turn.afterTool = false;
        }
        turn.received = true;
        turn.markdown += event.text;
        renderAssistant(turn.output, turn.markdown);
        scrollToLatest();
      } else if (event.type === "chat_error") {
        approval.hidden = true;
        currentTool = null;
        toolQueue = [];
        if (turn.received) addMessage("error", event.error || "Claude Code failed.");
        else {
          const output = turn.output || addMessage("error", "");
          output.textContent = event.error || "Claude Code failed.";
          output.classList.add("error");
        }
        turn = null;
        updateComposer();
      } else if (event.type === "chat_done") {
        approval.hidden = true;
        currentTool = null;
        toolQueue = [];
        if (!turn.received) {
          const output = turn.output || addMessage("assistant", "");
          output.textContent = "Claude returned an empty response.";
        }
        turn = null;
        updateComposer();
      }
    }
  });
  port.onDisconnect.addListener(() => fail(port.error?.message || "Connection closed. Try again."));
  handshakeTimer = setTimeout(() => fail("The helper did not respond. Check its installation and try again."), 5000);
  port.postMessage({ type: "ping", id: "sidebar-handshake" });
}

// Return a tool outcome to the matching CLI turn; report failures explicitly.
function answerTool(request, ok, text) {
  if (turn?.id === request.id) {
    if (!turn.received && turn.output?.textContent === "Thinking…") {
      turn.output.remove();
      turn.output = null;
    }
    const value = String(text);
    const bounded = value.length > 60000 ? value.slice(0, 60000) + "\n[Output truncated by the extension.]" : value;
    addToolEntry(request, ok, bounded, turn.tab?.url);
    turn.afterTool = true;
    connection.postMessage({ type: "tool_response", id: request.id, requestId: request.requestId, ok, text: bounded });
  }
}

// Display one pending tool request at a time, including the script being approved.
async function showNextTool() {
  if (currentTool || !toolQueue.length || !turn) return;
  const request = toolQueue.shift();
  currentTool = request;
  updateComposer();
  try {
    if (!turn.tab) throw new Error("No HTTP or HTTPS page was active when the message was sent.");
    const tab = await browser.tabs.get(turn.tab.id);
    if (currentTool !== request || turn?.id !== request.id) return;
    if (tab.url !== turn.tab.url) throw new Error("The selected tab navigated since the message was sent.");
    const args = request.arguments;
    if (!args || typeof args !== "object" || Array.isArray(args) ||
        (request.name === "page_overview" && (Object.keys(args).some((key) => key !== "selector") || (args.selector !== undefined && (typeof args.selector !== "string" || args.selector.length > 2048)))) ||
        (request.name === "execute_script" && (typeof args.code !== "string" || !args.code.trim() || args.code.length > 100000)) ||
        !["page_overview", "execute_script"].includes(request.name)) throw new Error("Invalid browser tool request.");
    if (skipApproval.checked) {
      void executeTool(request, false);
      return;
    }
    toolDescription.textContent = request.name === "page_overview" ?
      `Claude wants an overview of ${args.selector ? `the element matching ${args.selector}` : "the page"}.` :
      "Claude wants to run this JavaScript in the page. It can read and modify the page.";
    toolUrl.textContent = tab.url;
    toolCode.hidden = request.name !== "execute_script";
    toolCode.textContent = request.name === "execute_script" ? args.code : "";
    toolAllow.disabled = false;
    toolDeny.disabled = false;
    approval.hidden = false;
    toolDeny.focus();
  } catch (error) {
    if (currentTool === request) {
      answerTool(request, false, error.message);
      currentTool = null;
      updateComposer();
      void showNextTool();
    }
  }
}

// Finish the current approval and show any subsequent request.
function finishTool() {
  approval.hidden = true;
  currentTool = null;
  updateComposer();
  void showNextTool();
}

toolDeny.addEventListener("click", () => {
  if (!currentTool) return;
  answerTool(currentTool, false, "The user denied page access.");
  finishTool();
});

// Run a validated tool request and report its result to Claude.
async function executeTool(request, mayRequestPermission) {
  if (!request || !turn?.tab || currentTool !== request) return;
  const tab = turn.tab;
  toolAllow.disabled = toolDeny.disabled = true;
  generationLabel.textContent = "Running page tool…";
  try {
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
    if (current.url !== tab.url) throw new Error("The selected tab navigated before the operation was approved.");
    let result;
    if (request.name === "page_overview") {
      // Summarize the page in the tab's isolated content context.
      result = await browser.scripting.executeScript({ target: { tabId: tab.id }, args: [request.arguments.selector || null], func: window.pageOverview });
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
      result = await browser.userScripts.execute({ target: { tabId: tab.id }, world: "MAIN", js: [{ code }] });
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
    answerTool(request, false, error.message || String(error));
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

// Send the draft and selected settings to the helper as a single CLI turn.
composer.addEventListener("submit", async (event) => {
  event.preventDefault();
  const prompt = message.value.trim();
  if (!prompt || turn || resetRequestId || !connection || chatView.hidden) return;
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
  message.value = "";
  updateComposer();
  try {
    // Bind all tools in this turn to the tab that was active at submission.
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (turn !== thisTurn) return;
    if (tab?.id != null && /^https?:\/\//i.test(tab.url || "")) thisTurn.tab = { id: tab.id, url: tab.url };
    sendPrompt(connection, id, prompt, selectedModel, selectedEffort, bytes);
    conversationStarted = true;
    updateComposer();
  } catch (error) {
    try { connection.postMessage({ type: "chat_cancel", id }); } catch (_) {}
    message.value = prompt;
    output.textContent = `Could not send message: ${error.message}`;
    output.classList.add("error");
    turn = null;
    updateComposer();
  }
});
// Reset the helper first so the visible chat only clears after it succeeds.
newChat.addEventListener("click", () => {
  if (turn || resetRequestId || !connection || chatView.hidden) return;
  resetRequestId = crypto.randomUUID();
  updateComposer();
  try {
    connection.postMessage({ type: "new_chat", id: resetRequestId });
  } catch (error) {
    resetRequestId = null;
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
connect();
