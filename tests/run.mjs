// Runs the app's own script outside a browser and tests its pure logic.
//
//   node tests/run.mjs
//
// No dependencies and no network: index.html's inline <script> is executed in
// a Node `vm` context with a minimal stand-in for the page (every element is an
// inert stub, storage is in memory, fetch fails unless a test replaces it).
// The app's top-level functions and `let`/`const` state live in that context,
// so tests/app.test.js - which runs in the same context - can call and inspect
// them directly. Exit code 1 if any test fails.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(here, '..', 'index.html'), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('No inline <script> found in index.html'); process.exit(1); }

// ---- A page that does nothing ----
// Elements keep the plain properties the app reads back (value, textContent,
// innerHTML, checked...); anything else is a callable, chainable no-op.
function makeElement() {
  const store = { value: '', textContent: '', innerHTML: '', className: '', checked: false, title: '', disabled: false };
  const classes = new Set();
  const base = {
    style: {}, dataset: {}, children: [], options: [],
    classList: {
      add: (...c) => c.forEach(x => classes.add(x)), remove: (...c) => c.forEach(x => classes.delete(x)),
      toggle: (c, on) => { const v = on === undefined ? !classes.has(c) : !!on; v ? classes.add(c) : classes.delete(c); return v; },
      contains: c => classes.has(c),
    },
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    querySelectorAll: () => [], querySelector: () => null, closest: () => null,
    [Symbol.iterator]: function* () {},
  };
  const noop = new Proxy(function () {}, { get: (t, k) => k === Symbol.iterator ? function* () {} : noop, apply: () => noop });
  return new Proxy(base, {
    get(t, k) {
      if (k in store) return store[k];
      if (k in t) return t[k];
      if (k === 'parentElement') return makeElement();
      return noop;
    },
    set(t, k, v) {
      if (k in store) store[k] = v; else t[k] = v;
      // The app escapes text by writing textContent and reading innerHTML back.
      if (k === 'textContent') store.innerHTML = String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return true;
    },
  });
}
const elements = new Map();
const document = {
  getElementById: id => { if (!elements.has(id)) elements.set(id, makeElement()); return elements.get(id); },
  querySelector: () => null, querySelectorAll: () => [],
  createElement: () => makeElement(), addEventListener() {}, removeEventListener() {},
  documentElement: makeElement(), scrollingElement: makeElement(), body: makeElement(),
  activeElement: null, hidden: false, title: 'Static Portfolio Tracker', referrer: '',
};
// The first-visit sample prefetch would only log network errors here.
const memory = new Map([['stonks_welcome_dismissed', '1']]);
const localStorage = {
  getItem: k => (memory.has(k) ? memory.get(k) : null),
  setItem: (k, v) => { memory.set(k, String(v)); },
  removeItem: k => { memory.delete(k); },
  clear: () => memory.clear(),
};
const ctx = {
  console, document, localStorage,
  navigator: { userAgent: 'node', vendor: '', platform: 'node', maxTouchPoints: 0, clipboard: null },
  location: { hostname: 'localhost', protocol: 'http:', origin: 'http://localhost', pathname: '/', hash: '' },
  history: { replaceState() {} },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  requestAnimationFrame: () => 0, cancelAnimationFrame() {},
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval() {},
  fetch: async url => { throw new Error('network disabled in tests: ' + url); },
  addEventListener() {}, removeEventListener() {},
  innerWidth: 1280, innerHeight: 800,
  AbortSignal, AbortController, DOMException, URLSearchParams, Intl, structuredClone, TextDecoder, TextEncoder,
  // Downloads are captured, not saved: the last Blob's text lands in __lastDownload.
  URL: class extends URL { static createObjectURL() { return 'blob:test'; } static revokeObjectURL() {} },
  Blob: class { constructor(parts) { ctx.__lastDownload = parts.join(''); } },
  // Uploads: a 'file' is { text } and is read back asynchronously, like the real thing.
  FileReader: class { readAsText(file) { this.result = file.text; setTimeout(() => this.onload && this.onload({ target: this }), 0); } },
  Image: class {}, CSS: { escape: s => String(s) },
  confirm: () => true, alert() {}, prompt: () => null,
};
ctx.window = ctx;
ctx.globalThis = ctx;

// ---- Boot check: a browser that refuses site storage ----
// Reading localStorage throws there (SecurityError). The app has to boot on
// its in-memory fallback rather than die at the first read. Same page, its own
// context, storage made to throw on access.
{
  const blocked = { ...ctx, document: { ...document }, console: { ...console, warn() {}, log() {} } };
  Object.defineProperty(blocked, 'localStorage', { get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } });
  blocked.window = blocked; blocked.globalThis = blocked;
  vm.createContext(blocked);
  let bootError = null;
  try { vm.runInContext(m[1], blocked, { filename: 'index.html <script> (storage blocked)' }); } catch (e) { bootError = e; }
  const memOnly = !bootError && vm.runInContext('appStorage.__memoryOnly === true && typeof renderTable === "function"', blocked);
  console.log((memOnly ? '  ok    ' : '  FAIL  ') + 'boots with site storage blocked, on the in-memory fallback'
    + (bootError ? '\n          ' + bootError.message : ''));
  if (!memOnly) process.exitCode = 1;
}

vm.createContext(ctx);
vm.runInContext(m[1], ctx, { filename: 'index.html <script>' });

// ---- The tests ----
const results = [];
ctx.__results = results;
vm.runInContext(`
  globalThis.__tests = [];
  globalThis.test = (name, fn) => __tests.push({ name, fn });
  globalThis.eq = (got, want, msg) => {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g !== w) throw new Error((msg ? msg + ': ' : '') + 'expected ' + w + ', got ' + g);
  };
  globalThis.near = (got, want, tol, msg) => {
    if (typeof got !== 'number' || Math.abs(got - want) > tol) throw new Error((msg ? msg + ': ' : '') + 'expected ' + want + ' +/- ' + tol + ', got ' + got);
  };
  globalThis.ok = (cond, msg) => { if (!cond) throw new Error(msg || 'expected true'); };
`, ctx);
vm.runInContext(fs.readFileSync(path.join(here, 'app.test.js'), 'utf8'), ctx, { filename: 'tests/app.test.js' });
const realFetch = ctx.fetch;
for (const t of ctx.__tests) {
  try {
    await t.fn();
    results.push([true, t.name]);
  } catch (e) {
    results.push([false, t.name, e && e.message]);
  } finally {
    ctx.fetch = realFetch;   // a test that stubs the network can't leak it
  }
}
let failed = 0;
for (const [pass, name, msg] of results) {
  if (!pass) failed++;
  console.log((pass ? '  ok    ' : '  FAIL  ') + name + (pass ? '' : '\n          ' + msg));
}
console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
