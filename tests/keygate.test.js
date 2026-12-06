// keygate.js: the game's key listeners, registered on window (capture
// phase) as the page loads, relaying to the handler a running map sets.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const H = require("./helpers");

function loadGate() {
  const added = [];
  const window = {
    addEventListener(type, fn, opt) { added.push({ type, fn, capture: opt === true || !!(opt && opt.capture) }); },
  };
  const code = fs.readFileSync(path.join(global.ROOT, "scripts", "keygate.js"), "utf8");
  vm.runInNewContext(code, { window });
  return { window, added };
}

test("keygate: listens to keydown and keyup on window in the capture phase", () => {
  const { added } = loadGate();
  H.eq(added.map((a) => a.type).sort().join(","), "keydown,keyup", "both key events");
  H.assert(added.every((a) => a.capture), "capture phase");
});

test("keygate: relays to the handler only while one is set", () => {
  const { window, added } = loadGate();
  const seen = [];
  const fire = (type) => added.filter((a) => a.type === type).forEach((a) => a.fn({ type }));
  fire("keydown"); // no map running: nothing to call, nothing thrown
  window.hitKeyGate.handler = (e) => seen.push(e.type);
  fire("keydown");
  fire("keyup");
  window.hitKeyGate.handler = null;
  fire("keydown");
  H.eq(seen.join(","), "keydown,keyup", "events while the handler was set");
});

test("keygate: every page that can start a map loads it first in <head>", () => {
  const pages = fs.readdirSync(global.ROOT).filter((f) => f.endsWith(".html"));
  let checked = 0;
  for (const page of pages) {
    const html = fs.readFileSync(path.join(global.ROOT, page), "utf8");
    if (!html.includes("scripts/launchgame.js")) continue;
    checked++;
    const head = html.slice(html.indexOf("<head>"));
    const first = head.match(/<script\b[^>]*>/);
    H.assert(first && first[0].includes('src="scripts/keygate.js"'), page + ": keygate.js is the first script in <head>");
  }
  H.assert(checked >= 6, "found the game pages (" + checked + ")");
});
