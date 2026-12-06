# Bundled skins

Each folder here is an osu! skin that Settings > Skin can switch to (`scripts/skin.js` lists them as `SKINS`, and `scripts/settings.js` repeats the ids in `SKIN_IDS`). A skin replaces only the parts it provides; WebOsu's own sprites and hitsounds fill in the rest.

With a skin, gameplay follows osu!stable rather than WebOsu's own look (`scripts/stableplay.js`, `scripts/overlay/stablehud.js`, `scripts/overlay/keycounter.js`):

- Judgements are the skin's `hit0` to `hit300` images, with stable's animation (bounce in, or drop and tilt for a miss; a skin with `particle300` gets the slow-growing style for 300s, without drawing the particles). A slider shows one judgement for the whole slider, at its end. The last object of a combo shows `hit300g` (all 300s) or `hit300k` / `hit100k` (100s but no 50 or miss).
- The HUD is stable's: score at the top right, accuracy under it with the song-progress pie to its left, combo at the bottom left with its pop-out, the HP bar at the top left, and the input overlay for the key counter. A transparent element hides that part but keeps its size, so a wide blank `score-percent` moves the accuracy toward the middle, as in osu!.
- The newer spinner (`spinner-top`, `-bottom`, `-middle`, `-middle2`), with `spinner-approachcircle`, `spinner-spin` and `spinner-clear`.
- Follow points every 32 osu! pixels, animated when the skin has `followpoint-0`, `-1`...
- The cursor trail: with a `cursormiddle`, one long line of `cursortrail` dots; without, a dot per frame.
- A map without combo colours takes the skin's, or osu!'s default colours if the skin has none.

## What a skin folder holds

Only the files WebOsu draws or plays, taken from the skin's `.osk` by `bundle_skin.py` (needs Pillow and ffmpeg):

```
python -I skins/bundle_skin.py <extracted .osk folder> skins/<id>
```

- Circles and sliders: `hitcircle`, `hitcircleoverlay`, `approachcircle`, `sliderb0`, `sliderfollowcircle`, `reversearrow`, `sliderscorepoint`, `followpoint` (or its frames), and `default-0` to `default-9` (combo numbers, from `HitCirclePrefix`).
- Judgements: `hit0`, `hit50`, `hit100`, `hit100k`, `hit300`, `hit300g`, `hit300k`, each as frames (`hit300-0`...) when the skin animates it, which osu! prefers over the single image.
- HUD: `score-0` to `score-9`, `score-comma`, `score-dot`, `score-percent`, `score-x` (from `ScorePrefix`; `combo-*` too when `ComboPrefix` differs), `scorebar-bg`, `scorebar-colour`, `inputoverlay-background`, `inputoverlay-key`.
- Spinner: the newer style's images when the skin has no `spinner-background`, plus `spinner-spin` and `spinner-clear`.
- Cursor: `cursor` with `cursormiddle` drawn over it, centred, as one image; `cursortrail`.
- Hitsounds: `normal-`, `soft-` and `drum-` with `hitnormal`, `hitwhistle`, `hitfinish`, `hitclap` and `slidertick`, plus `combobreak`. Each is stored as `.ogg` and as `.wav` (Safari plays the WAV copies).

The `@2x` version of an image is used when the skin has one. A fully transparent image is not copied; skin.json records its size instead.

## skin.json

```json
{
  "name": "owc Skin Remake",
  "author": "R1gel",
  "images": {
    "hitcircleoverlay": { "file": "hitcircleoverlay@2x.png", "scale": 2 },
    "score-percent": { "blank": true, "scale": 2, "width": 2200, "height": 100 },
    "hit300": { "frames": [{ "file": "hit300-0.png", "scale": 1 }] }
  },
  "sounds": ["normal-hitnormal", "combobreak"],
  "hitCircleOverlap": 170,
  "scoreOverlap": 0,
  "comboOverlap": 0,
  "allowSliderBallTint": false,
  "cursorExpand": true,
  "cursorTrailLong": true,
  "inputOverlayText": [0, 0, 0],
  "particles": [300]
}
```

- `images` maps an osu! element name to its file and scale (2 for `@2x`), to `{ "blank": true, ... }` with the transparent image's pixel size, or to `{ "frames": [...] }` for an animation.
- `sounds` lists the hitsounds present, without extension.
- `hitCircleOverlap`, `scoreOverlap` and `comboOverlap` are from `skin.ini`, in 1x pixels: how far digits overlap.
- `cursorTrailLong` is true when the skin has a `cursormiddle` (osu!'s long trail).
- `inputOverlayText` is `InputOverlayText` from `skin.ini` (black by default).
- `particles` lists the judgements that have a `particle50`, `particle100` or `particle300` image.
- `combos`, `sliderBorder` and `sliderTrackOverride` are `skin.ini` colours, when the skin sets them.
- `allowSliderBallTint` and `cursorExpand` are copied from `skin.ini`. WebOsu never tints the slider ball and does not read `cursorExpand` yet.

## owc/

[OWC Skin Remake](https://skins.osuck.net/skins/3301) by R1gel, a remake of the osu! World Cup tournament skin. The skin has no `hitcircle` image, so circles keep WebOsu's tinted disc under the skin's overlay, as osu! itself falls back to its default. Its `scorebar-ki` and `sliderscorepoint` are missing too; osu! would draw its default ones, WebOsu draws no HP marker and keeps its own tick.
