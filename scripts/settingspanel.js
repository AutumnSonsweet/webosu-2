// @ts-check
// In-page settings: the navbar's Settings link opens the settings panel
// over the current page instead of navigating to settings.html, so the
// beatmap lists, their scroll position and the loaded game engine stay as
// they are. settings.html remains the one source of the panel (fetched
// while the page is idle, so opening is instant) and still works when
// opened directly or in a new tab.
(function () {
  "use strict";
  /** @type {HTMLDivElement | null} .settings-overlay, once built */
  var overlay = null;
  /** @type {Promise<HTMLDivElement> | null} while fetching / building */
  var building = null;
  /** @type {Element | null} */
  var lastFocus = null;
  /** @type {HTMLElement[]} */
  var inerted = [];
  /** @type {string | undefined} */
  var browseAtOpen;

  /** @param {string} src @returns {Promise<void>} */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error("could not load " + src)); };
      s.src = src;
      document.head.appendChild(s);
    });
  }

  // 404, FAQ and History load neither the settings binder nor the report
  // (nor the beatmap cache).
  function ensureScripts() {
    var p = Promise.resolve();
    if (typeof window.getDownloadUrl !== "function") p = p.then(function () { return loadScript("scripts/config.js"); });
    if (typeof window.setOptionPanel !== "function") p = p.then(function () { return loadScript("scripts/settings.js"); });
    if (!window.perfReport) p = p.then(function () { return loadScript("scripts/perfreport.js"); });
    // the beatmap cache rows
    if (!window.localforage) p = p.then(function () { return loadScript("scripts/lib/localforage.min.js"); });
    if (!window.oszCache) p = p.then(function () { return loadScript("scripts/oszcache.js"); });
    return p;
  }

  /** @returns {Promise<HTMLDivElement>} */
  function build() {
    if (overlay) return Promise.resolve(overlay);
    if (building) return building;
    building = Promise.all([
      // revalidate: a cached page from before a deploy could lack new rows
      fetch("settings.html", { cache: "no-cache" }).then(function (r) {
        if (!r.ok) throw new Error("settings.html: HTTP " + r.status);
        return r.text();
      }),
      ensureScripts(),
    ]).then(function (res) {
      var doc = new DOMParser().parseFromString(res[0], "text/html");
      var panel = doc.getElementById("settings-panel");
      if (!panel) throw new Error("settings.html has no #settings-panel");
      var el = document.createElement("div");
      el.className = "settings-overlay";
      el.hidden = true;
      var sheet = document.createElement("div");
      sheet.className = "settings-sheet";
      sheet.setAttribute("role", "dialog");
      sheet.setAttribute("aria-modal", "true");
      sheet.setAttribute("aria-label", "Settings");
      sheet.tabIndex = -1;
      var closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "settings-close";
      closeBtn.setAttribute("aria-label", "Close");
      closeBtn.title = "Close (Esc)";
      closeBtn.addEventListener("click", close);
      sheet.appendChild(closeBtn);
      sheet.appendChild(document.importNode(panel, true));
      el.appendChild(sheet);
      // Close on a click on the backdrop, but not when a drag that began on
      // a slider in the sheet ends there.
      var downOnBackdrop = false;
      el.addEventListener("mousedown", function (e) { downOnBackdrop = e.target === el; });
      el.addEventListener("click", function (e) {
        if (downOnBackdrop && e.target === el) close();
        downOnBackdrop = false;
      });
      document.body.appendChild(el);
      // binds by id, so only now that the rows are in the document
      if (window.setOptionPanel) window.setOptionPanel();
      if (window.perfReport && typeof window.perfReport.bindButton === "function") window.perfReport.bindButton();
      overlay = el;
      building = null;
      return el;
    });
    building.catch(function () { building = null; }); // try again next time
    return building;
  }

  /** @returns {boolean} */
  function isOpen() {
    return !!overlay && !overlay.hidden;
  }

  function open() {
    if (isOpen()) return Promise.resolve();
    lastFocus = document.activeElement;
    return build().then(function (el) {
      browseAtOpen = window.gamesettings ? window.gamesettings.apiBrowsing : undefined;
      // keep focus and screen readers inside the dialog
      inerted = [];
      var kids = document.body.children;
      for (var i = 0; i < kids.length; ++i) {
        var kid = /** @type {HTMLElement} */ (kids[i]);
        if (kid !== el && !kid.inert) {
          kid.inert = true;
          inerted.push(kid);
        }
      }
      el.hidden = false;
      el.scrollTop = 0;
      document.documentElement.classList.add("settings-open");
      try { /** @type {HTMLElement} */ (el.firstChild).focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }, function (err) {
      console.warn("in-page settings unavailable, opening the page instead:", err);
      window.location.href = "settings.html";
    });
  }

  function close() {
    if (!overlay || overlay.hidden) return;
    overlay.hidden = true;
    document.documentElement.classList.remove("settings-open");
    for (var i = 0; i < inerted.length; ++i) inerted[i].inert = false;
    inerted = [];
    try { if (lastFocus instanceof HTMLElement) lastFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    lastFocus = null;
    // The lists on this page came from the mirror chosen before.
    if (window.gamesettings && window.gamesettings.apiBrowsing !== browseAtOpen &&
        document.querySelector(".beatmap-list")) {
      window.location.reload();
    }
  }

  document.addEventListener("click", function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var a = e.target instanceof Element ? e.target.closest('a[href="settings.html"]') : null;
    if (!a) return;
    e.preventDefault();
    open();
  });

  // Esc closes. A key-binding button that is listening stops the event on
  // document first, so there Esc still becomes the pause key.
  window.addEventListener("keydown", function (e) {
    if ((e.key === "Escape" || e.keyCode === 27) && isOpen()) {
      e.preventDefault();
      close();
    }
  });

  // Fetch and build while the page is idle, so the first open is instant.
  function prefetch() {
    build().catch(function (err) { console.warn("settings prefetch failed:", err); });
  }
  window.addEventListener("load", function () {
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(prefetch, { timeout: 4000 });
    else setTimeout(prefetch, 1500);
  });

  window.settingsPanel = { open: open, close: close, isOpen: isOpen };
})();
