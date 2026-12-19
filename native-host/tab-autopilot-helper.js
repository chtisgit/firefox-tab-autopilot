#!/usr/bin/env node
"use strict";

const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const net = require("node:net");
const { randomBytes } = require("node:crypto");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { TextDecoder } = require("node:util");
const MAX_MESSAGE_BYTES = 1024 * 1024;
const MAX_PROMPT_BYTES = 16 * 1024 * 1024;
const MAX_CHUNK_UNITS = 32 * 1024;
const MODELS = new Set(["sonnet", "opus", "haiku"]);
const EFFORTS = new Set(["low", "medium", "high", "xhigh", "max"]);
const BROWSER_SYSTEM_PROMPT = `You are operating inside Tab Autopilot, a Firefox sidebar that lets the user chat with you and automate web pages. Your browser tools operate on the selected automation tab. Use them to inspect and interact with web pages on the user's behalf. The user can observe your actions and approve or deny browser operations.

When interacting with web pages, act like a human user so the user can follow along visually. Prefer visible page interactions over making API requests in the background.

- Navigation within a site: Find the relevant link or button on the page and click it with execute_script, passing its CSS selector in highlightSelectors. Avoid jumping directly to URLs using navigate or location.href. If a click causes navigation and the script reports an interruption, inspect the resulting page before deciding whether the action failed.
- Searches and forms: Locate the input field, highlight it, focus it, and fill in the text, setting the value and dispatching input/change events so the page reacts. Submit using the page's normal interaction, such as an Enter key press or a click on the highlighted search or submit button. Avoid constructing search URLs.
- Always supply highlightSelectors for the elements you interact with, including elements you click, focus, type into, or otherwise modify. Perform one visible interaction per tool call. A visible interaction may be followed by read-only inspection within the same tool call. Read-only inspection of multiple elements or page structure can be grouped in one call.
- Use the navigate tool for opening a site initially, going back or forward, reloading, or opening a URL the user explicitly provides.
- Only fall back to direct URLs or background API requests if the visible approach fails, and tell the user when you do.
- Script-generated clicks do not provide trusted user activation. If an operation requires genuine user input, such as media playback or opening a popup, ask the user to perform that action.

Avoid mentioning CSS selectors, HTML tags, specifics about how you use tool calls or other implementation details unless the user specifically asks for them.`;
const littleEndian = os.endianness() === "LE";
const decoder = new TextDecoder("utf-8", { fatal: true });
// Read the installed protocol version rather than the current source checkout.
let protocolVersion = null;
try {
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, "protocol-version.json"), "utf8")).version;
  if (Number.isSafeInteger(version) && version > 0) protocolVersion = version;
} catch (error) { console.error(`Could not read helper protocol version: ${error.message}`); }
let protocolCompatible = false;
let pending = Buffer.alloc(0);
let expectedLength = null;
let active = null;
let sessionId = null;
let incoming = null;
let rejectedId = null;
let workingDirectory = null;
let conversationId = null;
let lockPath = null;
const lockToken = randomBytes(24).toString("hex");
const conversationRoot = path.join(os.homedir(), ".local", "share", "firefox-tab-autopilot", "conversations");
// Keep bridge files separate so Claude's working directory starts empty.
const bridgeDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "tab-autopilot-bridge-"));
const socketPath = path.join(bridgeDirectory, "mcp.sock");
const token = randomBytes(32).toString("hex");
const toolRequests = new Map();
const bridge = net.createServer((socket) => {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("error", () => {});
  socket.on("data", (chunk) => {
    buffer += chunk;
    if (buffer.length > 512 * 1024) return socket.destroy();
    const end = buffer.indexOf("\n");
    if (end < 0) return;
    socket.removeAllListeners("data");
    let request;
    try { request = JSON.parse(buffer.slice(0, end)); } catch { return socket.destroy(); }
    if (request.token !== token || !active || typeof request.id !== "string" || request.id.length > 100 ||
        !["page_overview", "execute_script", "navigate", "take_screenshot"].includes(request.name) || !request.arguments ||
        typeof request.arguments !== "object" || Array.isArray(request.arguments) || toolRequests.has(request.id) ||
        (request.name === "execute_script" && request.arguments.highlightSelectors !== undefined &&
          (!Array.isArray(request.arguments.highlightSelectors) || request.arguments.highlightSelectors.length > 10 ||
            request.arguments.highlightSelectors.some(selector => typeof selector !== "string" || !selector.trim() || selector.length > 2048)))) {
      return socket.end(JSON.stringify({ ok: false, text: "Invalid or inactive browser tool request." }) + "\n");
    }
    const relay = { type: "tool_request", id: active.id, requestId: request.id, name: request.name, arguments: request.arguments };
    if (Number.isSafeInteger(request.expiresAt) && request.expiresAt >= 0) relay.expiresAt = request.expiresAt;
    if (Buffer.byteLength(JSON.stringify(relay), "utf8") > MAX_MESSAGE_BYTES) {
      return socket.end(JSON.stringify({ ok: false, text: "Browser tool request is too large." }) + "\n");
    }
    toolRequests.set(request.id, { socket, turnId: active.id, name: request.name });
    socket.on("close", () => {
      if (!toolRequests.delete(request.id)) return;
      // Unblock the sidebar if the MCP client abandons or times out this request.
      if (active?.id === relay.id) writeMessage({ type: "tool_cancelled", id: relay.id, requestId: request.id });
    });
    writeMessage(relay);
  });
});
const bridgeReady = new Promise((resolve, reject) => {
  bridge.once("error", reject);
  bridge.listen(socketPath, resolve);
});
// CLI discovers only this explicit MCP server; the token and socket stay in a private directory.
const mcpConfigPath = path.join(bridgeDirectory, "mcp.json");
fs.writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { firefox: {
  command: process.execPath, args: [path.join(__dirname, "browser-mcp.js")],
  env: { TAB_AUTOPILOT_SOCKET: socketPath, TAB_AUTOPILOT_TOKEN: token },
} } }), { mode: 0o600 });

// Write a native-messaging JSON frame without mixing diagnostic output into stdout.
function writeMessage(message) {
  const payload = Buffer.from(JSON.stringify(message), "utf8");
  if (payload.length > MAX_MESSAGE_BYTES) throw new Error("Native response exceeds size limit");
  const header = Buffer.alloc(4);
  if (littleEndian) header.writeUInt32LE(payload.length); else header.writeUInt32BE(payload.length);
  process.stdout.write(Buffer.concat([header, payload]));
}

// Prefer the standard Claude Code install location, then the inherited PATH.
function claudeCommand() {
  if (process.env.TAB_AUTOPILOT_CLI) return process.env.TAB_AUTOPILOT_CLI;
  const name = process.platform === "win32" ? "claude.exe" : "claude";
  const installed = path.join(os.homedir(), ".local", "bin", name);
  try { fs.accessSync(installed, fs.constants.X_OK); return installed; } catch { return name; }
}

// Open a private per-window workspace and keep concurrent helpers from sharing it.
function openConversation(id, create) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error("Invalid conversation ID.");
  fs.mkdirSync(conversationRoot, { recursive: true, mode: 0o700 });
  const directory = path.join(conversationRoot, id);
  let created = false;
  if (create) {
    try { fs.mkdirSync(directory, { mode: 0o700 }); created = true; }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("Conversation directory is unavailable.");
  const lock = path.join(directory, "lock.json");
  try {
    const fd = fs.openSync(lock, "wx", 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token: lockToken })); } finally { fs.closeSync(fd); }
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    let old;
    try { old = JSON.parse(fs.readFileSync(lock, "utf8")); } catch { throw new Error("Conversation is locked by another helper."); }
    if (!Number.isSafeInteger(old.pid) || old.pid < 1) throw new Error("Conversation has an invalid lock.");
    try { process.kill(old.pid, 0); throw new Error("Conversation is already open in another sidebar."); }
    catch (check) { if (check.code !== "ESRCH") throw check; }
    fs.unlinkSync(lock);
    const fd = fs.openSync(lock, "wx", 0o600);
    try { fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token: lockToken })); } finally { fs.closeSync(fd); }
  }
  try {
    const work = path.join(directory, "work");
    if (create && !fs.existsSync(work)) fs.mkdirSync(work, { mode: 0o700 });
    if (!fs.lstatSync(work).isDirectory()) throw new Error("Conversation workspace is unavailable.");
    const statePath = path.join(directory, "session.json");
    let savedSession = null;
    if (fs.existsSync(statePath)) {
      const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
      if (typeof state.sessionId !== "string" || !/^[0-9a-f-]{36}$/i.test(state.sessionId)) throw new Error("Invalid saved Claude session.");
      savedSession = state.sessionId;
    }
    return { id, directory, work, lock, sessionId: savedSession };
  } catch (error) {
    fs.unlinkSync(lock);
    if (created) fs.rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}

// Release only a lock created by this helper.
function releaseConversationLock() {
  if (!lockPath) return;
  try { if (JSON.parse(fs.readFileSync(lockPath, "utf8")).token === lockToken) fs.unlinkSync(lockPath); }
  catch (error) { if (error.code !== "ENOENT") console.error(`Could not release conversation lock: ${error.message}`); }
  lockPath = null;
}

// Launch one tool-free CLI turn and forward its streamed text and final result.
async function startChat(message) {
  const { id, prompt, model, effort } = message;
  if (typeof id !== "string" || id.length > 100 || !id ||
      typeof prompt !== "string" || !prompt.trim() || Buffer.byteLength(prompt) > MAX_PROMPT_BYTES ||
      !MODELS.has(model) || !EFFORTS.has(effort)) {
    writeMessage({ type: "chat_error", id: typeof id === "string" ? id : "", error: "Invalid chat request." });
    return;
  }
  if (active) {
    writeMessage({ type: "chat_error", id, error: "A message is already being processed." });
    return;
  }
  if (!workingDirectory) {
    writeMessage({ type: "chat_error", id, error: "No conversation is open." });
    return;
  }
  // Reserve the turn while waiting for the local bridge to listen.
  const reservation = { id, child: null };
  active = reservation;
  try { await bridgeReady; } catch (error) {
    active = null;
    writeMessage({ type: "chat_error", id, error: `Could not start browser tool bridge: ${error.message}` });
    return;
  }
  if (active !== reservation) return;
  const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--model", model, "--effort", effort, "--tools", "", "--no-chrome",
    "--strict-mcp-config", "--mcp-config", mcpConfigPath,
    "--allowedTools", "mcp__firefox__page_overview,mcp__firefox__execute_script,mcp__firefox__navigate,mcp__firefox__take_screenshot",
    "--append-system-prompt", BROWSER_SYSTEM_PROMPT,
    "--settings", '{"disableAllHooks":true}', "--disable-slash-commands"];
  if (sessionId) args.push("--resume", sessionId);
  const env = { ...process.env };
  delete env.CLAUDECODE;
  let child;
  try {
    child = spawn(claudeCommand(), args, { cwd: workingDirectory, env, stdio: ["pipe", "pipe", "pipe"] });
  } catch (error) {
    active = null;
    writeMessage({ type: "chat_error", id, error: `Could not start Claude Code: ${error.message}` });
    return;
  }
  const turn = { child, id, stderr: "", result: null, streamed: false, error: null };
  active = turn;
  writeMessage({ type: "chat_started", id });
  // Pipe the prompt rather than exposing it in argv or hitting argument limits.
  child.stdin.on("error", (error) => {
    if (error.code !== "EPIPE") turn.error = `Could not send prompt to Claude Code: ${error.message}`;
  });
  child.stdin.end(prompt, "utf8");
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { turn.stderr = (turn.stderr + chunk).slice(-8192); });
  child.on("error", (error) => { turn.error = error.code === "ENOENT" ? "Claude Code was not found. Install it and sign in with `claude`." : `Could not start Claude Code: ${error.message}`; });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("line", (line) => {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    const delta = event?.type === "stream_event" && event.event?.type === "content_block_delta" && event.event.delta?.type === "text_delta" ? event.event.delta.text : null;
    if (typeof delta === "string" && delta) {
      turn.streamed = true;
      for (let i = 0; i < delta.length; i += 16384) writeMessage({ type: "chat_delta", id, text: delta.slice(i, i + 16384) });
    }
    if (event?.type === "result") turn.result = event;
  });
  child.on("close", (code, signal) => {
    if (active !== turn) return;
    active = null;
    // Resolve outstanding browser requests if the CLI finishes or fails.
    for (const [requestId, request] of toolRequests) {
      if (request.turnId === id) {
        request.socket.end(JSON.stringify({ ok: false, text: "Claude's turn ended." }) + "\n");
        toolRequests.delete(requestId);
      }
    }
    const result = turn.result;
    if (turn.error || code !== 0 || !result || result.is_error) {
      const reason = turn.error || (result?.is_error && typeof result.result === "string" && result.result) || turn.stderr.trim() || (signal ? `Claude Code stopped (${signal}).` : `Claude Code failed (exit ${code}).`);
      writeMessage({ type: "chat_error", id, error: String(reason).slice(0, 8192) });
      return;
    }
    if (!turn.streamed && typeof result.result === "string") {
      for (let i = 0; i < result.result.length; i += 16384) writeMessage({ type: "chat_delta", id, text: result.result.slice(i, i + 16384) });
    }
    if (typeof result.session_id !== "string" || !/^[0-9a-f-]{36}$/i.test(result.session_id)) {
      writeMessage({ type: "chat_error", id, error: "Claude did not return a valid session ID; the conversation cannot be resumed." });
      return;
    }
    try {
      const statePath = path.join(conversationRoot, conversationId, "session.json");
      const temporary = `${statePath}.${process.pid}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify({ sessionId: result.session_id }), { mode: 0o600 });
      fs.renameSync(temporary, statePath);
      sessionId = result.session_id;
    } catch (error) {
      writeMessage({ type: "chat_error", id, error: `Could not save Claude session: ${error.message}` });
      return;
    }
    writeMessage({ type: "chat_done", id });
  });
}

function validImage(image) {
  return image?.mimeType === "image/jpeg" && Number.isInteger(image.width) && image.width > 0 && image.width <= 1600 &&
    Number.isInteger(image.height) && image.height > 0 && image.height <= 1600 &&
    typeof image.data === "string" && image.data.length <= 900000 && image.data.length % 4 === 0 &&
    /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(image.data);
}

// Assemble an ordered, size-limited prompt before starting the CLI.
function handleMessage(message) {
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    return writeMessage({ type: "error", error: "Unsupported message" });
  }
  if (message.type === "ping" && typeof message.id === "string") {
    protocolCompatible = protocolVersion !== null && message.protocolVersion === protocolVersion;
    return writeMessage({ type: "pong", id: message.id, protocolVersion });
  }
  if (!protocolCompatible) {
    return writeMessage({ type: message.type === "open_chat" ? "open_chat_error" : "error", id: message.id, error: "Incompatible sidebar and helper protocol versions. Install matching extension and helper versions." });
  }
  if (message.type === "open_chat") {
    try {
      if (conversationId || active || incoming || typeof message.conversationId !== "string" || typeof message.create !== "boolean") throw new Error("Invalid open chat request.");
      const opened = openConversation(message.conversationId, message.create);
      conversationId = opened.id; workingDirectory = opened.work; sessionId = opened.sessionId; lockPath = opened.lock;
      return writeMessage({ type: "open_chat_done", id: message.id, resumed: !!sessionId });
    } catch (error) { return writeMessage({ type: "open_chat_error", id: message.id, error: error.message }); }
  }
  if (message.type === "discard_chat") {
    try {
      const previous = message.conversationId;
      if (typeof previous !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(previous) || previous === conversationId) throw new Error("Invalid conversation ID.");
      const directory = path.join(conversationRoot, previous);
      if (fs.existsSync(directory)) {
        if (!fs.lstatSync(directory).isDirectory() || fs.existsSync(path.join(directory, "lock.json"))) throw new Error("Previous conversation is in use.");
        fs.rmSync(directory, { recursive: true, force: true });
      }
    } catch (error) { console.error(`Could not remove previous conversation: ${error.message}`); }
    return;
  }
  if (message.type === "new_chat") {
    const id = typeof message.id === "string" && message.id.length <= 100 ? message.id : "";
    if (!id || active || incoming) {
      return writeMessage({ type: "new_chat_error", id, error: active || incoming ? "A message is already being processed." : "Invalid new chat request." });
    }
    try {
      const opened = openConversation(message.conversationId, true);
      const previousId = conversationId;
      releaseConversationLock();
      conversationId = opened.id; workingDirectory = opened.work; sessionId = opened.sessionId; lockPath = opened.lock;
      rejectedId = null;
      return writeMessage({ type: "new_chat_done", id, previousId });
    } catch (error) {
      return writeMessage({ type: "new_chat_error", id, error: `Could not start a new chat: ${error.message}` });
    }
  }
  if (message.type === "tool_response") {
    const request = toolRequests.get(message.requestId);
    if (request && active && request.turnId === active.id && message.id === active.id) {
      toolRequests.delete(message.requestId);
      const needsImage = request.name === "take_screenshot" && message.ok === true;
      const valid = typeof message.ok === "boolean" && typeof message.text === "string" && message.text.length <= 300000 &&
        (needsImage ? validImage(message.image) : message.image === undefined);
      const response = valid ? { ok: message.ok, text: message.text, ...(needsImage ? { image: message.image } : {}) } :
        { ok: false, text: "Invalid browser tool response." };
      const payload = JSON.stringify(response) + "\n";
      request.socket.end(Buffer.byteLength(payload) <= MAX_MESSAGE_BYTES ? payload : JSON.stringify({ ok: false, text: "Browser tool response is too large." }) + "\n");
    }
    return;
  }
  if (message.type === "chat_start") {
    const { id, model, effort, bytes } = message;
    if (typeof id !== "string" || !id || id.length > 100 || !MODELS.has(model) || !EFFORTS.has(effort) ||
        !Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_PROMPT_BYTES || active || incoming) {
      if (typeof id === "string" && id.length <= 100) rejectedId = id;
      return writeMessage({ type: "chat_error", id: typeof id === "string" && id.length <= 100 ? id : "", error: active || incoming ? "A message is already being processed." : "Invalid or oversized chat request." });
    }
    rejectedId = null;
    incoming = { id, model, effort, bytes, received: 0, next: 0, chunks: [] };
    return;
  }
  if ((message.type === "chat_chunk" || message.type === "chat_end") && message.id === rejectedId) return;
  if (message.type === "chat_chunk") {
    if (!incoming || message.id !== incoming.id) return;
    if (message.index !== incoming.next || typeof message.text !== "string" || !message.text.length || message.text.length > MAX_CHUNK_UNITS) {
      const id = incoming.id;
      incoming = null;
      rejectedId = id;
      return writeMessage({ type: "chat_error", id, error: "Invalid prompt chunk." });
    }
    incoming.received += Buffer.byteLength(message.text, "utf8");
    if (incoming.received > incoming.bytes || incoming.received > MAX_PROMPT_BYTES) {
      const id = incoming.id;
      incoming = null;
      rejectedId = id;
      return writeMessage({ type: "chat_error", id, error: "Prompt exceeds its declared size." });
    }
    incoming.chunks.push(message.text);
    incoming.next++;
    return;
  }
  if (message.type === "chat_end") {
    if (!incoming || message.id !== incoming.id) return;
    const transfer = incoming;
    incoming = null;
    if (message.chunks !== transfer.next || transfer.received !== transfer.bytes) {
      return writeMessage({ type: "chat_error", id: transfer.id, error: "Incomplete prompt transfer." });
    }
    return startChat({ id: transfer.id, model: transfer.model, effort: transfer.effort, prompt: transfer.chunks.join("") });
  }
  if (message.type === "chat_cancel" && incoming && message.id === incoming.id) {
    incoming = null;
    return;
  }
  writeMessage({ type: "error", error: "Unsupported message" });
}

// Decode complete native frames while retaining partial headers and bodies.
function receive(chunk) {
  pending = Buffer.concat([pending, chunk]);
  while (true) {
    if (expectedLength === null) {
      if (pending.length < 4) return;
      expectedLength = littleEndian ? pending.readUInt32LE(0) : pending.readUInt32BE(0);
      pending = pending.subarray(4);
      if (expectedLength > MAX_MESSAGE_BYTES) throw new Error("Native message exceeds size limit");
    }
    if (pending.length < expectedLength) return;
    const message = JSON.parse(decoder.decode(pending.subarray(0, expectedLength)));
    pending = pending.subarray(expectedLength);
    expectedLength = null;
    handleMessage(message);
  }
}

process.stdin.on("data", (chunk) => {
  try { receive(chunk); } catch (error) {
    console.error(`Native messaging error: ${error.message}`);
    process.exitCode = 1;
    process.stdin.destroy();
  }
});
// Closing Firefox's connection must also stop any running CLI turn.
function stopChild() {
  if (active) {
    const child = active.child;
    active = null;
    child?.kill();
  }
}

// Release the workspace lock but retain the conversation for reopening.
function cleanup() {
  for (const request of toolRequests.values()) request.socket.destroy();
  toolRequests.clear();
  if (bridge.listening) bridge.close();
  releaseConversationLock();
  for (const directory of [bridgeDirectory]) {
    try { fs.rmSync(directory, { recursive: true, force: true }); }
    catch (error) { console.error(`Could not remove temporary directory: ${error.message}`); }
  }
}
process.stdin.on("end", () => {
  if (expectedLength !== null || pending.length !== 0) {
    console.error("Native messaging error: Incomplete native message");
    process.exitCode = 1;
  }
  stopChild();
  cleanup();
});
process.on("exit", cleanup);
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => { stopChild(); cleanup(); process.exit(0); });
}
