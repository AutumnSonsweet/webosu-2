// settingspanel.js: the navbar's Settings link opens settings.html's panel
// over the current page. Plus static checks on the pages that carry it.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const H = require("./helpers");

function el(tag) {
  const e = {
    tagName: String(tag).toUpperCase(), children: [], attrs: {}, hidden: false, inert: false,
    listeners: {}, className: "", textContent: "", scrollTop: 5, focused: 0,
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(c) { this.children.push(c); c.parentNode = this; return c; },
    addEventListener(t, fn) { (this.listeners[t] = this.listeners[t] || []).push(fn); },
    fire(t, ev) { (this.listeners[t] || []).forEach((fn) => fn(ev)); },
    focus() { this.focused++; },
    get firstChild() { return this.children[0] || null; },
  };
  return e;
}

// A page with the panel script loaded; `opts` adjust the environment.
function loadPanel(opts = {}) {
  const docListeners = {}, winListeners = {};
  const classes = new Set();
  const body = el("body");
  body.appendChild(el("nav"));
  body.appendChild(el("main"));
  const head = el("head");
  const fetches = [];
  const calls = { setOptionPanel: 0, bindButton: 0, reload: 0 };
  const window = {
    location: { href: "index.html", reload() { calls.reload++; } },
    addEventListener(t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
    gamesettings: { apiBrowsing: "sayobot" },
    getDownloadUrl() {},
    setOptionPanel() { calls.setOptionPanel++; },
    perfReport: { bindButton() { calls.bindButton++; } },
    localforage: {}, // and the beatmap cache rows' scripts
    oszCache: {},
  };
  const document = {
    head, body, activeElement: null,
    documentElement: { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c) } },
    createElement: el,
    importNode: (n) => n,
    addEventListener(t, fn) { (docListeners[t] = docListeners[t] || []).push(fn); },
    querySelector: (sel) => (sel === ".beatmap-list" && opts.lists ? {} : null),
  };
  const panel = el("div");
  panel.id = "settings-panel";
  class Element {}
  class HTMLElement extends Element {}
  const ctx = {
    Element, HTMLElement,
    window, document, console: { warn() {} }, setTimeout, Promise,
    fetch(url, init) {
      fetches.push({ url, init });
      if (opts.fetchFails) return Promise.reject(new Error("offline"));
      return Promise.resolve({ ok: true, text: () => Promise.resolve("<html>settings</html>") });
    },
    DOMParser: function () { this.parseFromString = () => ({ getElementById: (id) => (id === "settings-panel" ? panel : null) }); },
  };
  window.window = window;
  vm.runInNewContext(fs.readFileSync(path.join(global.ROOT, "scripts", "settingspanel.js"), "utf8"), ctx);
  const link = Object.assign(new Element(), { closest: (sel) => (sel === 'a[href="settings.html"]' ? link : null) });
  const click = (mods = {}) => {
    const ev = { button: 0, target: link, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...mods };
    (docListeners.click || []).forEach((fn) => fn(ev));
    return ev;
  };
  const key = (k) => {
    const ev = { key: k, keyCode: k === "Escape" ? 27 : 0, prevented: false, preventDefault() { this.prevented = true; } };
    (winListeners.keydown || []).forEach((fn) => fn(ev));
    return ev;
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const overlay = () => body.children.find((c) => c.className === "settings-overlay");
  return { window, body, classes, fetches, calls, click, key, settle, overlay, panel, winListeners };
}

test("settingspanel: the Settings link opens the panel over the page", async () => {
  const p = loadPanel();
  const ev = p.click();
  H.eq(ev.defaultPrevented, true, "no navigation");
  await p.settle();
  const ov = p.overlay();
  H.assert(ov, "overlay added to the page");
  H.eq(ov.hidden, false, "shown");
  H.eq(p.classes.has("settings-open"), true, "page scroll locked");
  H.eq(p.fetches.length, 1, "settings.html fetched once");
  H.eq(p.fetches[0].url, "settings.html", "from settings.html");
  H.eq(p.fetches[0].init.cache, "no-cache", "revalidated, never a stale copy");
  H.eq(p.calls.setOptionPanel, 1, "rows bound once they are in the page");
  H.eq(p.calls.bindButton, 1, "performance report button bound");
  const sheet = ov.firstChild;
  H.eq(sheet.attrs.role, "dialog", "a dialog");
  H.assert(sheet.children.includes(p.panel), "holds the settings panel");
  H.eq(sheet.focused, 1, "focus moves into it");
  H.eq(p.body.children.filter((c) => c !== ov).every((c) => c.inert), true, "the page behind is inert");
  H.eq(ov.scrollTop, 0, "opens at the top");
});

test("settingspanel: Esc, the close button and the backdrop close it", async () => {
  const p = loadPanel();
  p.click();
  await p.settle();
  const ov = p.overlay();
  H.eq(p.key("Escape").prevented, true, "Esc taken");
  H.eq(ov.hidden, true, "Esc closes");
  H.eq(p.classes.has("settings-open"), false, "scroll unlocked");
  H.eq(p.body.children.filter((c) => c !== ov).some((c) => c.inert), false, "page usable again");
  H.eq(p.key("Escape").prevented, false, "Esc left alone while closed");
  p.click();
  await p.settle();
  H.eq(p.fetches.length, 1, "reopening reuses the built panel");
  H.eq(p.calls.setOptionPanel, 1, "and its bindings");
  const closeBtn = ov.firstChild.children[0];
  closeBtn.fire("click", {});
  H.eq(ov.hidden, true, "close button closes");
  p.click();
  await p.settle();
  const sheet = ov.firstChild;
  // a slider drag that starts in the sheet and ends on the backdrop
  ov.fire("mousedown", { target: sheet });
  ov.fire("click", { target: ov });
  H.eq(ov.hidden, false, "a drag out of the sheet keeps it open");
  ov.fire("mousedown", { target: ov });
  ov.fire("click", { target: ov });
  H.eq(ov.hidden, true, "a click on the backdrop closes");
});

test("settingspanel: modified clicks still open the page in a new tab", async () => {
  const p = loadPanel();
  for (const mods of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
    H.eq(p.click(mods).defaultPrevented, false, "left to the browser: " + JSON.stringify(mods));
  }
  await p.settle();
  H.eq(p.fetches.length, 0, "nothing fetched");
});

test("settingspanel: if the panel can't load, the link goes to the page", async () => {
  const p = loadPanel({ fetchFails: true });
  p.click();
  await p.settle();
  await p.settle();
  H.eq(p.window.location.href, "settings.html", "navigates instead");
});

test("settingspanel: a new browse mirror reloads lists fetched from the old one", async () => {
  const p = loadPanel({ lists: true });
  p.click();
  await p.settle();
  p.key("Escape");
  H.eq(p.calls.reload, 0, "unchanged mirror: no reload");
  p.click();
  await p.settle();
  p.window.gamesettings.apiBrowsing = "mino";
  p.key("Escape");
  H.eq(p.calls.reload, 1, "changed mirror: the lists reload");
});

test("settingspanel: built ahead while the page is idle", async () => {
  const p = loadPanel();
  let idle = null;
  p.window.requestIdleCallback = (fn) => { idle = fn; };
  (p.winListeners.load || []).forEach((fn) => fn());
  H.eq(typeof idle, "function", "scheduled for idle time");
  idle();
  await p.settle();
  H.assert(p.overlay(), "built before the first click");
  H.eq(p.overlay().hidden, true, "but not shown");
  p.click();
  await p.settle();
  H.eq(p.fetches.length, 1, "the click reuses it");
  H.eq(p.overlay().hidden, false, "shown");
});

// ---- the pages ----
const read = (f) => fs.readFileSync(path.join(global.ROOT, f), "utf8").replace(/\r\n/g, "\n");
const navPages = () => fs.readdirSync(global.ROOT).filter((f) => f.endsWith(".html") && read(f).includes('<nav id="main-nav">'));
const navOf = (html) => {
  const m = html.match(/<nav id="main-nav">([\s\S]*?<\/nav>)\s*<\/nav>/);
  return m ? m[1].split("\n").map((l) => l.trim()).filter(Boolean).join("\n") : null;
};

// the same on every page but for which link is marked as the current page
const CURRENT = / aria-current="page"/g;

test("settingspanel: every page carries the same navbar inline", () => {
  const pages = navPages();
  H.assert(pages.length >= 10, "navbar pages found: " + pages.length);
  const ref = navOf(read("index.html")).replace(CURRENT, "");
  H.assert(ref && ref.includes('href="settings.html"'), "index navbar has the Settings link");
  for (const p of pages) {
    const html = read(p);
    H.eq(navOf(html).replace(CURRENT, ""), ref, p + ": same navbar as index.html");
    H.assert(!html.includes("navbar.html"), p + ": no navbar fetched after the page");
  }
});

test("settingspanel: each page marks its own link in the navbar, at most one", () => {
  for (const p of navPages()) {
    const nav = navOf(read(p));
    const marked = nav.match(/<a aria-current="page" href="([^"]+)"/g) || [];
    H.assert(marked.length <= 1, p + ": one current link, got " + marked.length);
    const linked = nav.includes('href="' + p + '"');
    if (linked) H.eq(marked.length, 1, p + ": its own link is marked");
    if (marked.length) H.assert(marked[0].includes('href="' + p + '"'), p + ": marks itself, got " + marked[0]);
  }
});

test("settingspanel: every navbar page but settings.html loads the panel", () => {
  for (const p of navPages()) {
    const loads = read(p).includes('<script src="scripts/settingspanel.js" defer></script>');
    H.eq(loads, p !== "settings.html", p);
  }
  H.assert(read("settings.html").includes('id="settings-panel"'), "settings.html has the panel");
});

test("settingspanel: the panel's ids are free on every page that opens it", () => {
  const s = read("settings.html");
  const start = s.indexOf('id="settings-panel"');
  const ids = new Set([...s.slice(start).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  H.assert(ids.size > 40, "panel ids: " + ids.size);
  for (const p of navPages()) {
    if (p === "settings.html") continue;
    for (const m of read(p).matchAll(/\bid="([^"]+)"/g)) {
      H.assert(!ids.has(m[1]), p + ": id " + m[1] + " also used by the settings panel");
    }
  }
});
