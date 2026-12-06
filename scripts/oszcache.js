// Beatmap cache: the .osz files of the maps played, kept in this browser
// (IndexedDB through localforage) so a map opens again without being
// downloaded again, and the lists can mark what is already here.
//
// Classic script. window.oszCache:
//   init()            starts once localforage is there (jsloader.js calls
//                     it after loading it; safe to call more than once)
//   has(sid)          the entry {size, time, video} or null (null until
//                     the index has loaded)
//   get(sid, {needVideo}) -> Promise<Blob | null>: null when absent, or
//                     when a copy with video is wanted and the one kept
//                     was downloaded without
//   put(sid, blob, {video}) -> Promise<boolean>: keeps it, first letting go
//                     of the least recently played maps to stay under the
//                     size limit; false when it does not fit or the cache
//                     is off
//   remove(sid), clear(), usage() -> {count, bytes}, limitBytes(),
//   enforceLimit()    after the limit setting changes
//   onChange(fn)      fn(sid) after a map is kept or dropped, fn(null)
//                     after the index loads or the cache is cleared
//
// Size limit: gamesettings.oszCacheMB (scripts/settings.js); 0 turns the
// cache off. Blobs are stored under "osz:<sid>", the index under "index".
(function () {
    "use strict";
    var INDEX_KEY = "index";
    var PREFIX = "osz:";
    var DEFAULT_MB = 256;
    var inst = null;
    var index = null; // sid -> {size, time, video}
    var initing = null;
    var listeners = [];
    var writes = Promise.resolve();

    function store() {
        if (inst) return inst;
        var lf = window.localforage;
        if (!lf || typeof lf.createInstance !== "function") return null;
        inst = lf.createInstance({ name: "webosu-osz", storeName: "osz" });
        return inst;
    }

    function key(sid) { return PREFIX + sid; }

    function notify(sid) {
        for (var i = 0; i < listeners.length; ++i) {
            try { listeners[i](sid); } catch (e) { console.error(e); }
        }
    }

    // writes one after another, each with the index as it is by then
    function saveIndex() {
        var s = store();
        writes = writes.then(function () { return s.setItem(INDEX_KEY, index); })
            .catch(function (e) { console.warn("beatmap cache index not saved:", e); });
        return writes;
    }

    function limitBytes() {
        var mb = window.gamesettings ? Number(window.gamesettings.oszCacheMB) : NaN;
        if (!(mb >= 0)) mb = DEFAULT_MB;
        return mb * 1024 * 1024;
    }

    function usage() {
        var count = 0, bytes = 0;
        if (index) for (var sid in index) { count++; bytes += index[sid].size || 0; }
        return { count: count, bytes: bytes };
    }

    function init() {
        if (initing) return initing;
        var s = store();
        if (!s) return Promise.resolve(false); // localforage not loaded yet
        initing = s.getItem(INDEX_KEY).then(function (v) {
            index = v && typeof v === "object" && !Array.isArray(v) ? v : {};
            // Another tab may have written blobs this index never heard of,
            // or a blob may be gone: keep the two in step.
            return s.keys().then(function (keys) {
                var have = {}, orphans = [], changed = false;
                keys.forEach(function (k) {
                    if (k.indexOf(PREFIX) !== 0) return;
                    var sid = k.slice(PREFIX.length);
                    have[sid] = true;
                    if (!index[sid]) orphans.push(k);
                });
                Object.keys(index).forEach(function (sid) {
                    if (!have[sid]) { delete index[sid]; changed = true; }
                });
                return Promise.all(orphans.map(function (k) { return s.removeItem(k); }))
                    .then(function () { if (changed) return saveIndex(); });
            });
        }).catch(function (e) {
            console.warn("beatmap cache unavailable:", e);
            index = index || {};
        }).then(function () {
            notify(null);
            return true;
        });
        return initing;
    }

    function has(sid) {
        return (index && index[sid]) || null;
    }

    function forget(sid) {
        if (!index || !index[sid]) return Promise.resolve();
        delete index[sid];
        var s = store();
        return Promise.all([s.removeItem(key(sid)).catch(function () {}), saveIndex()])
            .then(function () { notify(sid); });
    }

    function get(sid, opts) {
        return init().then(function () {
            var e = has(sid);
            if (!e || (opts && opts.needVideo && !e.video)) return null;
            return store().getItem(key(sid)).then(function (blob) {
                if (!blob || !(blob.size > 0)) {
                    forget(sid);
                    return null;
                }
                e.time = Date.now(); // played: last to go
                saveIndex();
                return blob;
            });
        }).catch(function (e) {
            console.warn("beatmap cache read failed:", e);
            return null;
        });
    }

    // drops the least recently played until `extra` more bytes fit
    function makeRoom(extra, keepSid) {
        var limit = limitBytes();
        var used = usage().bytes;
        if (used + extra <= limit) return Promise.resolve();
        var order = Object.keys(index).filter(function (sid) { return sid !== String(keepSid); })
            .sort(function (a, b) { return (index[a].time || 0) - (index[b].time || 0); });
        var drops = [];
        for (var i = 0; i < order.length && used + extra > limit; ++i) {
            used -= index[order[i]].size || 0;
            drops.push(order[i]);
        }
        return Promise.all(drops.map(forget));
    }

    function put(sid, blob, opts) {
        if (!blob || !(blob.size > 0)) return Promise.resolve(false);
        return init().then(function (ok) {
            if (!ok || !index) return false;
            var limit = limitBytes();
            if (blob.size > limit) return false; // off, or too big to keep
            var old = index[sid];
            var extra = blob.size - (old ? old.size || 0 : 0);
            return makeRoom(extra, sid).then(function () {
                return store().setItem(key(sid), blob);
            }).then(function () {
                index[sid] = { size: blob.size, time: Date.now(), video: !!(opts && opts.video) };
                return saveIndex();
            }).then(function () {
                notify(sid);
                return true;
            });
        }).catch(function (e) {
            console.warn("beatmap not cached:", e);
            return false;
        });
    }

    function clear() {
        return init().then(function (ok) {
            if (!ok) return;
            index = {};
            return store().clear().then(function () { notify(null); });
        }).catch(function (e) { console.warn("beatmap cache not cleared:", e); });
    }

    function enforceLimit() {
        return init().then(function (ok) { if (ok && index) return makeRoom(0, null); })
            .then(function () { notify(null); });
    }

    window.oszCache = {
        init: init,
        has: has,
        get: get,
        put: put,
        remove: forget,
        clear: clear,
        usage: usage,
        limitBytes: limitBytes,
        enforceLimit: enforceLimit,
        isReady: function () { return !!index; },
        onChange: function (fn) { listeners.push(fn); },
    };
    // pages that load localforage before this script
    init();
})();
