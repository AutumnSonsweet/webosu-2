// delayed js loader

// A classic script that fails to load is tried twice more (after 1 s, then
// 2 s); after that the Scripts line shows the failure. Modules are not
// retried: the browser keeps a failed module import for the page's lifetime.
function loadScript(url, callback, aux, attempt) {
	attempt = attempt || 0;
	let script = document.createElement("script");
	if (callback)
		script.onload = callback;
	script.onerror = function () {
		script.remove();
		if (attempt < 2 && !(aux && aux.type === "module")) {
			window.setTimeout(function () { loadScript(url, callback, aux, attempt + 1); }, 1000 * (attempt + 1));
			return;
		}
		console.error("could not load " + url);
		const line = document.getElementById("script-progress");
		if (line) line.classList.add("failed");
	};
	if (aux) {
		for (let key in aux) {
			script.setAttribute(key, aux[key]);
		}
	}
	script.src = url;
	document.head.appendChild(script);
}



// The game scripts, skin and hitsounds load as soon as the page is parsed.
// They used to wait until the beatmap list and the details of every map in
// it had come from the mirror: a slow mirror held the game back for seconds,
// and a failed request kept it from loading at all.
let gameScriptsStarted = false;
function loadGameScripts() {
	if (gameScriptsStarted) return;
	gameScriptsStarted = true;
	window.setTimeout(function(){
		let loaded = 0;
		loadScript("scripts/lib/zip.js", function(){
			window.zip.workerScriptsPath = 'scripts/lib/';
			loadScript("scripts/lib/zip-fs.js", checkdep);
		});
		// NOTE: pixi is an ES module (scripts/lib/pixi.mjs) imported by
		// the game modules themselves, not a classic script anymore.
		loadScript("scripts/lib/mp3parse.min.js", checkdep);
		loadScript("scripts/lib/localforage.min.js", checkdep);
		loadScript("scripts/lib/underscore.js", checkdep);
		loadScript("scripts/lib/sound.js", checkdep);
		function checkdep() {
			loaded += 1;
			if (loaded == 5) {
				// The game entry is an ES module (game code in scripts/*.js
				// uses import/export; the vendor globals above stay classic
				// scripts). It uses underscore and sound as it evaluates, so
				// it comes after all of them.
				loadScript("scripts/initgame.js", null, { type: "module" });
				// the beatmap cache needs localforage (scripts/oszcache.js)
				if (window.oszCache) window.oszCache.init();
				// load Liked list
				if (window.localforage) {
					if (!window.liked_sid_set_callbacks) window.liked_sid_set_callbacks = [];
					if (!window.video_sid_set_callbacks) window.video_sid_set_callbacks = [];
					localforage.getItem("likedsidset", function(err, item) {
	                    if (!err) {
	                    	// Migrate legacy Set storage to plain Array (JSON-safe).
	                    	// Old Set values serialized via localStorage fallback became {},
	                    	// which wiped favourites. normalizeLikedList is defined in
	                    	// addbeatmaplist.js when that script has loaded; fall back
	                    	// to a local minimal normalization otherwise.
	                    	var normalize = (typeof normalizeLikedList === "function")
	                    		? normalizeLikedList
	                    		: function (val) {
	                    			if (!val) return [];
	                    			if (typeof Set !== "undefined" && val instanceof Set) return Array.from(val);
	                    			if (Array.isArray(val)) return val.filter(function (x) { return x || x === 0; });
	                    			return [];
	                    		};
	                    	window.liked_sid_set = normalize(item);
	                    	// persist migrated form so old corrupt values don't linger
	                    	try {
	                    		if (item && !(Array.isArray(item))) {
	                    			localforage.setItem("likedsidset", window.liked_sid_set, function () {});
	                    		}
	                    	} catch (e) { /* ignore */ }
	                    	var cbs = window.liked_sid_set_callbacks || [];
	                    	for (let i=0; i<cbs.length; ++i) {
	                    		try { cbs[i](); } catch (e) { console.error(e); }
	                    	}
	                    	window.liked_sid_set_callbacks = [];
	                    }
	                    else {
	                    	console.error("failed loading liked list");
	                    	window.liked_sid_set = [];
	                    }
                	});
					// known-video registry (drives VIDEO badges independently
					// of provider flags); same load/drain pattern as liked.
					localforage.getItem("videosidset", function (err, item) {
						if (!err) {
							window.video_sid_set = (typeof normalizeSidList === "function")
								? normalizeSidList(item)
								: (Array.isArray(item) ? item : []);
						} else {
							console.error("failed loading video list");
							window.video_sid_set = [];
						}
						var vcbs = window.video_sid_set_callbacks || [];
						for (let i = 0; i < vcbs.length; ++i) {
							try { vcbs[i](); } catch (e) { console.error(e); }
						}
						window.video_sid_set_callbacks = [];
					});
				}
			}
		}

	}, 0);
}

// The beatmap list still calls this once it has loaded; by then it does nothing.
window.beatmaplistLoadedCallback = loadGameScripts;
if (document.readyState === "loading")
	document.addEventListener("DOMContentLoaded", loadGameScripts);
else
	loadGameScripts();

