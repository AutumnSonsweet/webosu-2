// @ts-check
// Hit-key gate: the game's key listeners, registered while the page loads.
// Listeners on one target run in the order they were added, and browser
// extensions add theirs once the page has loaded: one that swallowed the
// release of X on window left the game thinking X was held, so every later
// press was ignored. Load this as the first script in <head>; while a map
// runs, playerActions.js sets the handler.
(function () {
  /** @type {HitKeyGate} */
  var gate = { handler: null };
  /** @param {KeyboardEvent} e */
  function relay(e) {
    if (gate.handler) gate.handler(e);
  }
  window.addEventListener("keydown", relay, true);
  window.addEventListener("keyup", relay, true);
  window.hitKeyGate = gate;
})();
