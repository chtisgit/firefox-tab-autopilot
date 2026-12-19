'use strict';

// Exercise sidebar target selection against a small Firefox API simulation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const protocolVersion = JSON.parse(fs.readFileSync('native-host/protocol-version.json', 'utf8')).version;
const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const repository = 'https://github.com/chtisgit/firefox-tab-autopilot';
let platform = 'linux';

function event() {
  const listeners = [];
  return { addListener(fn) { listeners.push(fn); }, removeListener(fn) { const index = listeners.indexOf(fn); if (index >= 0) listeners.splice(index, 1); }, emit(...args) { for (const fn of [...listeners]) fn(...args); } };
}
function element() {
  return {
    hidden: false, disabled: false, value: '', textContent: '', title: '', open: false,
    listeners: {}, classList: { add() {} },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    dispatch(name, arg = {}) { return this.listeners[name]?.(arg); },
    showModal() { this.open = true; }, close() { this.open = false; },
    removeAttribute(name) { delete this[name]; }, focus() {}, append() {}, replaceChildren() {}, remove() {}, querySelectorAll() { return []; },
  };
}
const elements = new Map();
const get = (selector) => {
  if (!elements.has(selector)) elements.set(selector, element());
  return elements.get(selector);
};
get('#model').value = 'sonnet';
get('#effort').value = 'medium';
const tabs = new Map([
  [1, { id: 1, windowId: 8, active: true, title: 'First', url: 'https://first.test/' }],
  [2, { id: 2, windowId: 8, active: false, title: 'Second', url: 'https://second.test/' }],
]);
const windowValues = new Map();
const tabValues = new Map();
const storage = new Map();
const activated = event(), updated = event(), removed = event(), detached = event();
const navigationEvents = {
  onBeforeNavigate: event(), onCommitted: event(), onCompleted: event(),
  onErrorOccurred: event(), onHistoryStateUpdated: event(), onReferenceFragmentUpdated: event(),
  async getFrame({ tabId }) { const tab = tabs.get(tabId); return { url: tab.url, documentId: tab.documentId || "initial" }; },
};
const navigationCalls = [];
const indicatorMessages = [];
const indicatorPorts = [];
function indicatorPort(id, options) {
  const instance = {
    onMessage: event(), onDisconnect: event(), disconnected: false,
    postMessage(message) {
      indicatorMessages.push({ id, options, message });
      instance.onMessage.emit({ sequence: message.sequence, ok: true, visibleHighlights });
    },
    disconnect() { if (!instance.disconnected) { instance.disconnected = true; instance.onDisconnect.emit(); } },
  };
  indicatorPorts.push(instance);
  return instance;
}
const sent = [];
let portMessages;
let port;
let captureGranted = false;
let failImageStorage = false;
let captureCount = 0;
let captureResult = "data:image/jpeg;base64,/9j/AAAA";
const clone = (tab) => ({ ...tab });
const browser = {
  permissions: {
    async contains() { return captureGranted; },
    async request() { captureGranted = true; return true; },
  },
  webNavigation: navigationEvents,
  windows: { async getCurrent() { return { id: 8 }; } },
  sessions: {
    async getWindowValue(id, key) { return windowValues.get(key); },
    async setWindowValue(id, key, value) { windowValues.set(key, value); },
    async getTabValue(id, key) { return tabValues.get(`${id}:${key}`); },
    async setTabValue(id, key, value) { tabValues.set(`${id}:${key}`, value); },
  },
  tabs: {
    connect: indicatorPort,
    onActivated: activated, onUpdated: updated, onRemoved: removed, onDetached: detached,
    async query({ windowId, active }) { return [...tabs.values()].filter((tab) => tab.windowId === windowId && (active === undefined || tab.active === active)).map(clone); },
    async get(id) { if (!tabs.has(id)) throw new Error('Tab closed'); return clone(tabs.get(id)); },
    async goBack(id) { navigationCalls.push({ id, action: "back" }); },
    async goForward(id) { navigationCalls.push({ id, action: "forward" }); },
    async captureTab(id, options) { assert.equal(id, 2); captureCount++; return captureResult; },
    async reload(id) { navigationCalls.push({ id, action: "reload" }); },
    async update(id, options) { if (options?.url) { navigationCalls.push({ id, action: "goto", url: options.url }); return clone(tabs.get(id)); } for (const tab of tabs.values()) tab.active = tab.id === id; activated.emit({ windowId: 8, tabId: id }); return clone(tabs.get(id)); },
  },
  storage: { local: {
    async get(key) { return { [key]: storage.get(key) }; },
    async set(values) { if (failImageStorage && Object.values(values).some(state => state.history?.some(entry => entry.image))) throw new Error("Storage quota"); for (const [key, value] of Object.entries(values)) storage.set(key, value); },
  } },
  runtime: { getManifest() { return manifest; }, async getPlatformInfo() { return { os: platform }; }, getURL(path) { return `moz-extension://test/${path}`; }, connect() {
    portMessages = event();
    port = { onMessage: portMessages, onDisconnect: event(), disconnect() {}, postMessage(message) { sent.push(message); } };
    return port;
  } },
};
let pageScripting;
let failIndicator = false;
let visibleHighlights = false;
Object.defineProperty(browser, "scripting", {
  get() {
    return { executeScript(options) {
      if (options.files?.includes("page-indicator.js")) return failIndicator ? Promise.reject(new Error("Restricted visual injection")) : Promise.resolve([]);
      return pageScripting?.executeScript(options);
    }};
  },
  set(value) { pageScripting = value; },
});
const markdown = () => ({ renderer: { rules: {} }, utils: { escapeHtml: (s) => s }, render: (s) => s });
let acceleratePageTimeout = false;
const context = vm.createContext({
  browser, console, crypto: { randomUUID }, TextEncoder, URL,
  Image: class { async decode() {} naturalWidth = 100; naturalHeight = 50; },
  async fetch() { return { ok: true, async json() { return { version: protocolVersion }; } }; },
  setTimeout(fn, delay) { return setTimeout(fn, acceleratePageTimeout && delay === 2000 ? 5 : acceleratePageTimeout && delay === 30000 ? 20 : delay); }, clearTimeout,
  setInterval(fn, delay) { const timer = setInterval(fn, delay); timer.unref(); return timer; }, clearInterval,
  document: { querySelector: get, createElement: element },
  window: { addEventListener() {}, markdownit: markdown, DOMPurify: { sanitize: (s) => s } },
  requestAnimationFrame(fn) { fn(); },
});
const script = fs.readFileSync('sidebar.js', 'utf8');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const flush = async () => { for (let i = 0; i < 6; i++) await tick(); };
const value = (expression) => vm.runInContext(expression, context);

(async () => {
  vm.runInContext(script, context);
  await flush();
  portMessages.emit({ type: 'pong', id: 'sidebar-handshake', protocolVersion });
  portMessages.emit({ type: 'open_chat_done', id: 'sidebar-open', resumed: false });
  await flush();
  assert.equal(value('targetTab'), null, 'opening the sidebar does not fix a target');
  assert.equal(value('targetPending'), true);
  assert.equal(get('#tab-target').hidden, true, 'target bar is hidden before the first message');
  value('targetReady = false');
  await value('initializeTarget()');
  assert.equal(value('targetPending'), true, 'reopening before the first message still waits');
  await browser.tabs.update(2);
  await flush();
  assert.equal(value('targetTab'), null, 'switching before the first prompt does not fix a target');
  get('#message').value = 'Hello';
  await get('.composer').dispatch('submit', { preventDefault() {} });
  await flush();
  assert.equal(value('turn.tab.id'), 2, 'first prompt chooses the currently selected tab');
  assert.equal(get('.tab-target-summary').hidden, false, 'target is shown once selected');
  assert.match(sent.find((m) => m.type === 'chat_chunk').text, /second\.test/);
  assert.equal(indicatorMessages.at(-1).message.state, 'running', 'working border begins with the prompt before any tool');
  const firstIndicator = indicatorPorts.at(-1);
  let finishPageTool;
  browser.scripting = { executeScript() { return new Promise((resolve) => { finishPageTool = resolve; }); } };
  get('#skip-approval').checked = true;
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'tool-1', name: 'page_overview', arguments: {} });
  await flush();
  assert.equal(get('#generation-label').textContent, 'Running page tool…');
  assert.equal(indicatorMessages.at(-1).message.state, 'running');
  assert.equal(indicatorMessages.at(-1).id, 2);
  await browser.tabs.update(1);
  await flush();
  assert.equal(get('#generation-label').textContent, 'Running page tool…', 'tab updates must not claim automatic approval is waiting');
  assert.equal(value('targetTab.id'), 2, 'browsing another tab keeps the target');
  assert.equal(get('#switch-target').disabled, true, 'cannot change target during response');
  finishPageTool([{ result: 'Page overview' }]);
  await flush();
  assert.equal(sent.find((m) => m.type === 'tool_response' && m.requestId === 'tool-1')?.text, 'Page overview');
  assert.equal(get('#generation-label').textContent, 'Claude is generating…');
  assert.equal(firstIndicator.disconnected, false, 'working border persists between tool calls');
  let finishScript;
  browser.userScripts = { execute() { return new Promise((resolve) => { finishScript = resolve; }); } };
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'tool-2', name: 'execute_script', arguments: { code: 'location.href = "/next";' } });
  await flush();
  updated.emit(2, { status: 'loading' }, clone(tabs.get(2)));
  await flush();
  assert.match(sent.find((m) => m.type === 'tool_response' && m.requestId === 'tool-2')?.text, /page navigated/i, 'navigation must unblock an unresolved script');
  finishScript([{ result: '{"result":null,"logs":[]}' }]);
  await flush();
  assert.equal(sent.filter((m) => m.type === 'tool_response' && m.requestId === 'tool-2').length, 1, 'late results must be ignored');
  assert.equal(firstIndicator.disconnected, true, 'navigation removes the old document border');
  updated.emit(2, {status:'complete'}, clone(tabs.get(2)));
  await flush();
  assert.equal(indicatorPorts.at(-1).disconnected, false, 'working border returns on the new page');
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'tool-3', name: 'execute_script', arguments: { code: 'return 1;' } });
  await flush();
  portMessages.emit({ type: 'tool_cancelled', id: value('turn.id'), requestId: 'tool-3' });
  await flush();
  assert.equal(value('currentTool'), null, 'an abandoned request must not block the queue');
  assert.equal(indicatorPorts.at(-1).disconnected, false, 'tool cancellation keeps the response border');
  assert.equal(sent.some((m) => m.type === 'tool_response' && m.requestId === 'tool-3'), false);
  get('#skip-approval').checked = false;
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'highlight', name: 'execute_script', arguments: { code: 'return 1;', highlightSelectors: ['#search', '.item'] } });
  await flush();
  assert.equal(indicatorMessages.at(-1).message.state, 'running');
  assert.equal(indicatorMessages.at(-1).message.selectors.length, 0, 'selectors are not resolved before approval');
  visibleHighlights = true;
  get('#tool-allow').dispatch('click');
  await flush();
  assert.equal(indicatorMessages.at(-1).message.state, 'running');
  assert.deepEqual(Array.from(indicatorMessages.at(-1).message.selectors), ['#search', '.item']);
  await new Promise(resolve => setTimeout(resolve, 520));
  visibleHighlights = false;
  finishScript([{ result: '{"result":1,"logs":[]}' }]);
  await flush();
  assert.equal(indicatorPorts.at(-1).disconnected, false, 'script completion keeps the working border');
  assert.equal(indicatorMessages.at(-1).message.selectors.length, 0, 'script completion removes highlights');
  get('#skip-approval').checked = true;
  failIndicator = true;
  value("stopToolIndicator()");
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'highlight-unavailable', name: 'execute_script', arguments: { code: 'return 1;', highlightSelectors: ['#missing'] } });
  await flush();
  finishScript([{ result: '{"result":1,"logs":[]}' }]);
  await flush();
  assert.equal(sent.find(m => m.type === 'tool_response' && m.requestId === 'highlight-unavailable').ok, true, 'visual injection failure does not block the script');
  failIndicator = false;
  updated.emit(2, {status:'complete'}, clone(tabs.get(2)));
  await flush();
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'tool-4', name: 'page_overview', arguments: {} });
  await flush();
  finishPageTool([{ result: 'Next overview' }]);
  await flush();
  assert.equal(sent.find((m) => m.type === 'tool_response' && m.requestId === 'tool-4')?.text, 'Next overview', 'later tools run after cancellation');
  acceleratePageTimeout = true;
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'tool-5', name: 'execute_script', arguments: { code: 'await new Promise(() => {});' } });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await flush();
  assert.match(sent.find((m) => m.type === 'tool_response' && m.requestId === 'tool-5')?.text, /did not finish within 30 seconds/i);
  assert.equal(value('currentTool'), null, 'a stalled browser operation must not block the queue');
  assert.equal(indicatorPorts.at(-1).disconnected, false, 'tool timeout keeps response border');
  acceleratePageTimeout = false;
  const navigationRequest = async (id, args) => {
    portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: id, name: 'navigate', arguments: args });
    await flush();
  };
  const navResult = (id) => sent.find((m) => m.type === 'tool_response' && m.requestId === id);
  const navEvent = (name, url, documentId = 'initial', extra = {}) => navigationEvents[name].emit({ tabId: 2, frameId: 0, url, documentId, ...extra });
  get('#skip-approval').checked = false;
  await navigationRequest('nav-goto', { action: 'goto', url: 'https://second.test/redirect' });
  assert.match(get('#tool-description').textContent, /redirect/);
  assert.equal(navigationCalls.length, 0, 'navigation waits for approval');
  get('#tool-allow').dispatch('click');
  await flush();
  assert.deepEqual(navigationCalls.at(-1), { id: 2, action: 'goto', url: 'https://second.test/redirect' });
  navEvent('onCompleted', tabs.get(2).url);
  await flush();
  assert.equal(navResult('nav-goto'), undefined, 'old document completion is ignored');
  navEvent('onBeforeNavigate', 'https://second.test/redirect');
  navEvent('onBeforeNavigate', 'https://second.test/final');
  navEvent('onErrorOccurred', 'https://second.test/redirect', 'initial', { error: 'NS_BINDING_ABORTED' });
  navEvent('onCommitted', 'https://second.test/final', 'nav-doc', { transitionQualifiers: ['server_redirect'] });
  Object.assign(tabs.get(2), { url: 'https://second.test/final', title: 'Destination', documentId: 'nav-doc' });
  navEvent('onCompleted', 'https://second.test/final', 'nav-doc');
  await flush();
  assert.deepEqual(JSON.parse(navResult('nav-goto').text), { status: 'complete', url: 'https://second.test/final', title: 'Destination' });
  assert.equal(tabs.get(1).active, true, 'navigation does not activate the automation tab');
  get('#skip-approval').checked = true;
  await navigationRequest('nav-back', { action: 'back' });
  assert.deepEqual(navigationCalls.at(-1), { id: 2, action: 'back' });
  navEvent('onBeforeNavigate', 'https://second.test/');
  navEvent('onCommitted', 'https://second.test/', 'back-doc');
  Object.assign(tabs.get(2), { url: 'https://second.test/', documentId: 'back-doc' });
  navEvent('onCompleted', 'https://second.test/', 'back-doc');
  await flush();
  assert.equal(navResult('nav-back').ok, true);
  await navigationRequest('nav-forward', { action: 'forward' });
  assert.equal(navigationCalls.at(-1).action, 'forward');
  tabs.get(2).url = 'https://second.test/#next';
  navEvent('onReferenceFragmentUpdated', tabs.get(2).url, 'back-doc');
  await flush();
  assert.equal(navResult('nav-forward').ok, true);
  await navigationRequest('nav-reload', { action: 'reload' });
  navEvent('onBeforeNavigate', tabs.get(2).url);
  navEvent('onErrorOccurred', tabs.get(2).url, 'back-doc', { error: 'NS_ERROR_FAILURE' });
  await flush();
  assert.match(navResult('nav-reload').text, /NS_ERROR_FAILURE/);
  await navigationRequest('nav-invalid', { action: 'goto', url: 'file:///etc/passwd' });
  assert.equal(navResult('nav-invalid').ok, false);
  await navigationRequest('nav-competing', { action: 'goto', url: 'https://second.test/a' });
  navEvent('onBeforeNavigate', 'https://second.test/a');
  navEvent('onBeforeNavigate', 'https://second.test/b');
  navEvent('onCommitted', 'https://second.test/b', 'user-doc');
  await flush();
  assert.match(navResult('nav-competing').text, /Another navigation/);
  acceleratePageTimeout = true;
  await navigationRequest('nav-timeout', { action: 'reload' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await flush();
  assert.match(navResult('nav-timeout').text, /timed out/);
  acceleratePageTimeout = false;
  await navigationRequest('nav-cancel', { action: 'reload' });
  portMessages.emit({ type: 'tool_cancelled', id: value('turn.id'), requestId: 'nav-cancel' });
  await flush();
  assert.equal(navResult('nav-cancel'), undefined);
  assert.equal(value('currentTool'), null);
  // A missing history entry is reported if the browser refuses the command.
  const realBack = browser.tabs.goBack;
  browser.tabs.goBack = async () => { throw new Error('No history entry'); };
  await navigationRequest('nav-empty-history', { action: 'back' });
  assert.match(navResult('nav-empty-history').text, /No history entry/);
  browser.tabs.goBack = realBack;
  acceleratePageTimeout = true;
  await navigationRequest('nav-no-event', { action: 'forward' });
  await new Promise(resolve => setTimeout(resolve, 50));
  await flush();
  assert.match(navResult('nav-no-event').text, /no history entry/i);
  acceleratePageTimeout = false;
  await navigationRequest('nav-competing-history', { action: 'back' });
  navEvent('onReferenceFragmentUpdated', 'https://second.test/#unrelated', 'back-doc', { transitionQualifiers: [] });
  await flush();
  assert.match(navResult('nav-competing-history').text, /Another navigation/);
  get('#skip-approval').checked = false;
  await navigationRequest('nav-stale', { action: 'reload' });
  tabs.get(2).documentId = 'changed-document';
  get('#tool-allow').dispatch('click');
  await flush();
  assert.match(navResult('nav-stale').text, /page changed/i);
  const screenshotRequest = async (id, args = {}) => {
    portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: id, name: 'take_screenshot', arguments: args });
    await flush();
  };
  browser.scripting = { async executeScript() { return [{result:{width:100,height:50,pixelRatio:2}}]; } };
  get('#skip-approval').checked = true;
  await screenshotRequest('shot-permission');
  assert.equal(get('#tool-approval').hidden, false, 'optional all-sites permission requires a user gesture even with auto approval');
  assert.match(get('#tool-description').textContent, /all sites/);
  assert.equal(captureCount, 0);
  assert.equal(indicatorMessages.at(-1).message.state, 'running');
  get('#tool-allow').dispatch('click');
  await flush();
  const shot = navResult('shot-permission');
  assert.equal(shot.ok, true);
  assert.ok(indicatorMessages.some(message => message.message.state === 'hidden'), 'capture hides the overlay');
  assert.equal(indicatorPorts.at(-1).disconnected, false);
  assert.equal(indicatorMessages.at(-1).message.state, 'running', 'screenshot restores the working border');
  assert.equal(shot.image.mimeType, 'image/jpeg');
  assert.equal(shot.image.data, '/9j/AAAA');
  assert.equal(value('history.at(-1).image.data'), '/9j/AAAA');
  assert.equal(tabs.get(1).active, true);
  // A large screenshot is compressed/retried rather than passed through the text limit.
  const realCapture = browser.tabs.captureTab;
  let attempts = 0;
  browser.tabs.captureTab = async (id, options) => {
    attempts++;
    assert.equal(id, 2);
    if (attempts === 1) return 'data:image/jpeg;base64,/9j/' + 'A'.repeat(900000);
    assert.ok(options.quality < 85 && options.scale < 2);
    return captureResult;
  };
  await screenshotRequest('shot-retry', { selector: '#heading' });
  assert.equal(navResult('shot-retry').ok, true);
  assert.equal(attempts, 2);
  browser.tabs.captureTab = realCapture;
  get('#skip-approval').checked = false;
  await screenshotRequest('shot-deny');
  get('#tool-deny').dispatch('click');
  assert.equal(navResult('shot-deny').ok, false);
  assert.equal(navResult('shot-deny').image, undefined);
  get('#skip-approval').checked = true;
  let completeCapture;
  browser.tabs.captureTab = () => new Promise(resolve => { completeCapture = resolve; });
  await screenshotRequest('shot-navigation');
  updated.emit(2, {status:'loading'}, clone(tabs.get(2)));
  await flush();
  assert.match(navResult('shot-navigation').text, /navigated/);
  completeCapture(captureResult);
  await flush();
  updated.emit(2, {status:'complete'}, clone(tabs.get(2)));
  await flush();
  assert.equal(sent.filter(m => m.requestId === 'shot-navigation' && m.type === 'tool_response').length, 1);
  browser.tabs.captureTab = realCapture;
  failImageStorage = true;
  await value('saveConversation()');
  assert.equal(value('history.some(entry => entry.image)'), false, 'quota fallback preserves text and removes image previews');
  assert.match(get('#storage-note').textContent, /Screenshot previews/);
  failImageStorage = false;
  await screenshotRequest('shot-restored');
  await value('saveConversation()');
  assert.ok([...storage.values()].some(state => state.history.some(entry => entry.image?.data === '/9j/AAAA')));
  value('limitScreenshots(history, 0)');
  assert.equal(value('history.some(entry => entry.image)'), false, 'budget eviction keeps tool metadata');
  get('#skip-approval').checked = false;
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'tool-6', name: 'page_overview', arguments: {}, expiresAt: Date.now() + 100 });
  await flush();
  assert.equal(get('#tool-countdown').hidden, false, 'manual approval shows the deadline');
  assert.equal(get('#tool-countdown-time').textContent, '00:01');
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(get('#tool-countdown-time').textContent, '00:00');
  assert.equal(get('#tool-allow').disabled, true, 'approval cannot be granted after the deadline');
  assert.equal(indicatorPorts.at(-1).disconnected, false, 'expired approval keeps response border');
  portMessages.emit({ type: 'tool_cancelled', id: value('turn.id'), requestId: 'tool-6' });
  await flush();
  assert.equal(get('#tool-countdown').hidden, true, 'cancellation clears the countdown');
  portMessages.emit({ type: 'tool_request', id: value('turn.id'), requestId: 'tool-7', name: 'page_overview', arguments: {}, expiresAt: Date.now() + 65000 });
  await flush();
  assert.equal(get('#tool-countdown-time').textContent, '01:05', 'countdown is formatted in minutes and seconds');
  get('#tool-deny').dispatch('click');
  assert.equal(get('#tool-countdown').hidden, true, 'denial clears the countdown');
  assert.equal(indicatorPorts.at(-1).disconnected, false, 'denial keeps response border');
  assert.equal(get('#go-to-target').hidden, false);
  get('#go-to-target').dispatch('click');
  await flush();
  assert.equal(tabs.get(2).active, true, 'go-to action selects the target');
  await browser.tabs.update(1);
  await flush();
  portMessages.emit({ type: 'chat_done', id: value('turn.id') });
  await flush();
  assert.equal(indicatorPorts.at(-1).disconnected, true, 'response completion removes working border');
  get('#switch-target').dispatch('click');
  assert.equal(get('#switch-target-dialog').open, true, 'switch requires confirmation');
  get('#cancel-target').dispatch('click');
  assert.equal(value('targetTab.id'), 2, 'cancel leaves target unchanged');
  get('#switch-target').dispatch('click');
  await browser.tabs.update(2);
  await get('#confirm-target').dispatch('click');
  assert.equal(value('targetTab.id'), 2, 'changing tabs before confirmation does not retarget');
  await browser.tabs.update(1);
  await flush();
  get('#switch-target').dispatch('click');
  await get('#confirm-target').dispatch('click');
  await flush();
  assert.equal(value('targetTab.id'), 1, 'confirmation changes target');
  tabs.get(1).title = 'Navigated';
  updated.emit(1, { title: 'Navigated' }, clone(tabs.get(1)));
  await flush();
  assert.equal(get('#target-title').textContent, 'Navigated', 'target title follows navigation');
  assert.equal(windowValues.get('tab-autopilot-target'), tabValues.get('1:tab-autopilot-tab-id'));
  // Simulate sidebar reopening and restore by a tab marker, not a transient tab ID.
  value('targetTab = null; targetReady = false');
  await value('initializeTarget()');
  assert.equal(value('targetTab.id'), 1);
  tabs.delete(1);
  tabs.get(2).active = true;
  removed.emit(1, { windowId: 8 });
  await flush();
  assert.equal(value('targetTab'), null, 'closing target does not silently retarget');
  assert.equal(get('.tab-target-summary').hidden, true, 'target line is hidden after the target closes');
  assert.equal(windowValues.get('tab-autopilot-target'), 'none');
  assert.equal(get('#switch-target').hidden, false);
  assert.equal(get('#send').disabled, true);
  get('#new-chat').dispatch('click');
  portMessages.emit({ type: 'new_chat_done', id: value('resetRequestId') });
  await flush();
  assert.equal(value('targetPending'), true, 'new conversation waits for its first message');
  assert.equal(windowValues.get('tab-autopilot-target'), 'pending');
  get('#message').value = 'New conversation';
  await get('.composer').dispatch('submit', { preventDefault() {} });
  await flush();
  assert.equal(value('turn.tab.id'), 2, 'new conversation chooses its first prompt tab');
  portMessages.emit({ type: 'chat_done', id: value('turn.id') });
  await flush();
  assert.equal(get('#helper-install').hidden, true, 'the installer link is hidden while connected');
  assert.equal(get('#helper-install').href, `${repository}/blob/v${manifest.version}/installer/linux/README.md`);
  platform = 'win';
  await value('initializeHelperLink()');
  assert.equal(get('#helper-install').href, `${repository}/blob/v${manifest.version}/installer/windows/README.md`);
  platform = 'mac';
  await value('initializeHelperLink()');
  assert.equal(get('#helper-install').href, `${repository}/releases/tag/v${manifest.version}`);
  platform = 'linux';
  await value('initializeHelperLink()');
  value('connect()');
  assert.equal(get('#helper-install').hidden, true, 'retry hides the install link during connection');
  portMessages.emit({ type: 'disconnected', error: 'Native host not found' });
  assert.equal(get('#helper-install').hidden, false, 'missing helper shows matching installation instructions');
  assert.equal(get('#helper-install').textContent, `Install helper for v${manifest.version}`);
  for (const reported of [undefined, null, 0, String(protocolVersion), protocolVersion + 1]) {
    value('connect()');
    const openCount = sent.filter((message) => message.type === 'open_chat').length;
    portMessages.emit({ type: 'pong', id: 'sidebar-handshake', protocolVersion: reported });
    await flush();
    assert.equal(sent.filter((message) => message.type === 'open_chat').length, openCount, 'incompatible helper must not open a chat');
    assert.equal(get('#status').textContent, 'Incompatible local helper.');
    assert.equal(get('#helper-install').hidden, false, 'incompatible helper shows matching installation instructions');
    assert.match(get('#detail').textContent, /protocol/i);
    if (reported === protocolVersion + 1) assert.match(get('#detail').textContent, /Update the extension/);
    else assert.match(get('#detail').textContent, /installer/);
  }
  value('protocolVersion = 2; connect()');
  const oldOpenCount = sent.filter((message) => message.type === 'open_chat').length;
  portMessages.emit({ type: 'pong', id: 'sidebar-handshake', protocolVersion: 1 });
  assert.equal(sent.filter((message) => message.type === 'open_chat').length, oldOpenCount);
  assert.match(get('#detail').textContent, /installer/);
  value(`protocolVersion = ${protocolVersion}`);
  value('connect()');
  const openCount = sent.filter((message) => message.type === 'open_chat').length;
  portMessages.emit({ type: 'pong', id: 'sidebar-handshake', protocolVersion });
  assert.equal(sent.filter((message) => message.type === 'open_chat').length, openCount + 1, 'retry with matching helper opens a chat');
  portMessages.emit({ type: 'open_chat_done', id: 'sidebar-open', resumed: true });
  await flush();
  assert.equal(get('#helper-install').hidden, true, 'matching helper retry hides the installation link');
  context.fetch = async () => ({ ok: false });
  const sentBefore = sent.length;
  await value('initializeConversation()');
  assert.equal(sent.length, sentBefore, 'missing bundled protocol version does not connect');
  assert.equal(get('#status').textContent, 'Extension installation is invalid.');
  assert.equal(get('#helper-install').hidden, true, 'a damaged extension requires reinstalling the extension');
  context.fetch = async () => ({ ok: true, async json() { return { version: '1' }; } });
  await value('initializeConversation()');
  assert.equal(sent.length, sentBefore, 'invalid bundled protocol version does not connect');
  assert.equal(get('#status').textContent, 'Extension installation is invalid.');
  assert.equal(get('#helper-install').hidden, true, 'a damaged extension requires reinstalling the extension');
  console.log('Target selection, confirmation, turn binding, restoration and closure passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
