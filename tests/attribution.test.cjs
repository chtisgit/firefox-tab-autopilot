'use strict';

// Check that the page loads only its bundled, allowlisted notices as plain text.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const names = ['source-serif', 'markdown-it', 'dompurify', 'unexpected'];
const notices = names.map((name) => ({
  dataset: { license: name }, open: false, output: { textContent: '' },
  querySelector(selector) { assert.equal(selector, 'pre'); return this.output; },
  addEventListener(type, listener) { assert.equal(type, 'toggle'); this.toggle = listener; },
}));
let requests = [];
let failNext = false;
const context = vm.createContext({
  document: { querySelectorAll(selector) { assert.equal(selector, 'details[data-license]'); return notices; } },
  async fetch(path) {
    requests.push(path);
    if (failNext) { failNext = false; return { ok: false }; }
    return { ok: true, async text() { return fs.readFileSync(`.${path}`, 'utf8'); } };
  },
});
vm.runInContext(fs.readFileSync('attribution.js', 'utf8'), context);
(async () => {
  await notices[0].toggle();
  assert.equal(requests.length, 0, 'closed notices must not fetch');
  for (const [index, path] of ['/assets/SourceSerif4.LICENSE', '/vendor/markdown-it.LICENSE', '/vendor/dompurify.LICENSE'].entries()) {
    const notice = notices[index];
    notice.open = true;
    if (index === 0) {
      failNext = true;
      await notice.toggle();
      assert.match(notice.output.textContent, /Could not load/);
    }
    await notice.toggle();
    assert.equal(notice.output.textContent, fs.readFileSync(`.${path}`, 'utf8'));
    const count = requests.length;
    await notice.toggle();
    assert.equal(requests.length, count, 'loaded notices must not fetch again');
  }
  notices[3].open = true;
  const count = requests.length;
  await notices[3].toggle();
  assert.equal(requests.length, count, 'unknown paths must not be fetched');
  assert.match(notices[3].output.textContent, /Unknown license/);
  console.log('Bundled attribution notices, retry and path allowlist passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
