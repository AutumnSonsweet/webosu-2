# WebOsu 3

English | [简体中文](README.zh-CN.md)

Play osu! standard beatmaps in the browser, with nothing to install: **https://autumnsonsweet.github.io/webosu-3/**

WebOsu 3 continues [WebOsu-2](https://github.com/WebOsu-2/webosu-2.github.io), which its maintainers discontinued in October 2026 in favour of [wosu!](https://github.com/Mostlime12195/wosu). WebOsu-2 itself continued [the original WebOsu](https://github.com/111116/webosu). It is an unofficial implementation of [osu!](https://osu.ppy.sh): only the osu! standard mode is supported, and scoring and judgement can differ from the official game.

![game in action](screenshots/clip3.gif)

## What WebOsu 3 adds

- **Interface in English or Simplified Chinese.** It follows the browser language by default; you can change it under Settings > Display.
- **Compact beatmap cards**, four to a row on a laptop screen (each home page section fills two rows), with the status, difficulties, length and badges on the card and the download progress along its bottom edge.
- **Downloaded beatmaps are kept in the browser** (up to 256 MB by default, Settings > Beatmaps), so a map opens again without downloading, and its card says Cached. When the space runs out, the maps played longest ago make room.
- **Settings open over the current page.** You no longer have to leave the beatmap list to change a setting. The sections are listed at the side, with a search box.
- **Input**
  - Hit keys are read before browser extensions can take them.
  - Space skips the intro and resumes from the pause menu.
  - Optional high precision mouse: pointer lock with raw movement and a sensitivity setting, like osu!'s raw input.
  - Touch screens, as in osu!droid: aim with one hand in the playfield, sliding or tapping the objects, and tap with the other in the strip beside the playfield, which hits at the cursor without moving it. Two fingers there alternate the two buttons for streams. Each finger releases only its own button, and a finger keeps the role it landed with. Choose the side or turn the strip off under Settings > Input (with it off, every finger hits where it lands). The strip needs room beside the playfield, so hold a phone sideways. To pause, hold the pause button at the edge of the screen (on the side away from the strip) for half a second, until its ring fills; a tap or a finger sliding over it does not pause.
- **Mods screen.** Open it with Mods in the navigation bar or with F1. The mods are grouped by kind in osu!lazer's colours; beside them, sliders set a speed multiplier (0.5x to 2x) and circle size, approach rate, overall difficulty and HP drain values that replace the beatmap's. Approach rate and overall difficulty scale with the speed, or stay as set when locked. The screen shows the values the map plays at and the score multiplier. Hold Alt while dragging a slider (or with the arrow keys) for steps of 0.01, as in McOsu. The screen shrinks to fit the window instead of scrolling.
- **Skins.** Besides WebOsu's own skin you can choose OWC Skin Remake (Settings > Skin). A skin is drawn as osu!stable draws it: its hit circles, sliders, cursor and long cursor trail, judgements (one per slider, with geki and katu at combo ends), spinner, animated follow points, HUD (score, accuracy, combo, HP bar, song-progress pie) and input overlay, plus its hitsounds.
- **Downloads** show their progress on the card and in a small box at the bottom left, which hides again once loading and downloads are done.
- **Sound.** Slider ticks and slider ends are timed on the music clock, so they stay on the beat when frames drop.
- **Display**
  - The hardware cursor is on by default.
  - A key counter at the right edge with K1, K2, M1 and M2, as in osu!, and the hit error meter at the bottom center.
  - Statistics at the left edge while you play, as in McOsu: live pp and the pp of a perfect play, star rating, BPM, AR, CS, OD, HP, unstable rate, misses and the 300 hit window. Choose the lines under Settings > Display. Star rating and pp are estimates from wosu!'s port of the osu! difficulty and performance formulas, so they can differ from the official values.
  - Render scale setting, native resolution by default.
  - Optional FPS counter.
  - Experimental low-latency rendering: frames are shown without waiting for the browser's compositor.
- **Performance report** (Settings > Display). It lists browser, GPU and display details, runs a 5-second smoothness test of the page, and adds the frame timings of the last map you played. Copy it and paste it when you report stutter.

Beatmaps come from public mirrors; you can choose the mirrors for browsing and for downloads in Settings.

## Running it locally

The site is static files with no build step. Serve the repository root with any web server, for example:

```
python -m http.server 8000
```

Then open http://127.0.0.1:8000/.

## Development

- `node tests/run.js` runs the test suite. It needs Node.js only, with no packages to install. Three gameplay tests also need the test map's song, which is not in the repository: put it at `tests/fixtures/map1/audio.mp3`; without it they skip.
- `npx -p typescript@5.9.3 tsc -p .` type-checks the scripts that start with `// @ts-check`.
- CI runs both, plus a syntax check and a minification smoke test, on every push to `master`.
- Each push to `master` publishes a minified copy to the `gh-pages` branch, which serves the site.

## Credits and license

- WebOsu by [111116](https://github.com/111116/webosu).
- WebOsu-2 by its contributors.
- Rendering by [PixiJS](https://pixijs.com) v8.
- [OWC Skin Remake](https://skins.osuck.net/skins/3301) by R1gel, a remake of the osu! World Cup tournament skin, bundled under `skins/owc/` (see [skins/README.md](skins/README.md)).
- Star rating and pp from [wosu!](https://github.com/Mostlime12195/wosu) (MIT license, see `scripts/pp/LICENSE-wosu.txt`).
- Beatmap mirrors as listed in Settings.

The code is under the MIT license (see [LICENSE](LICENSE)). Some media files are copyrighted by [ppy](https://github.com/ppy/) and others; check their licenses before you reuse them.
