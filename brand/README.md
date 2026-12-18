# Resona — identity system 1.0

Resona is a precise, personal desktop music player. The identity is one geometric idea, carried
through the symbol, the app icon and the wordmark: **a source, a body that resonates around it, and
the sound that leaves it.**

![Brand sheet](brand-sheet.png)

---

## 1. The symbol: the resonant R

A vertical stem flows tangentially into a ring. Inside the ring sits a single **tuned core**, the only
cyan element. From the bottom of the ring a 45° leg kicks out to the baseline. Read as a letter it is an
**R** for Resona. Read as an object it is a driver seen head-on: a dust cap inside a surround, mounted on
a stand. Read as physics it is resonance itself: a core whose energy sets the body around it ringing.

### Why this concept won

Four directions were built on the same grid, rendered at 1024/64/32/16 px and judged side by side
(see `explorations/`).

| # | Concept | Verdict |
|---|---------|---------|
| 01 | **Resonance peak**: a flat response with one tuned bar in cyan | Clear idea, but at every size it reads as a signal meter or bar chart. Generic, and close to the EQ-bar territory the brief rules out. |
| 02 | **Harmonic series**: bars at 1, 1/2, 1/3, 1/4 | True to the physics, but reads as a descending bar chart. Nothing ownable. |
| 03 | **Plucked string**: a cyan string between the two arcs of its vibration envelope | The strongest abstract option and very legible at 16 px. It drifts towards a Φ / "voice" glyph and says nothing about the name. |
| 04 | **Typographic R** with a D-shaped bowl and a cyan core | Legible, but the core reads as a tongue or an eye. It looks like a typeface R with a coloured blob. |
| ✓ | **Resonant R** (chosen) | Unites all three briefs: a **tuned core** (01), an **R built from audio geometry** (the brief's monogram idea), and **harmonic proportions** (02). It is a monogram, so it is recognisable without the wordmark. Its silhouette (ring + stem + leg) holds up down to a 16 px pixel master. It does not resemble Spotify, Apple Music, SoundCloud, Tidal, Deezer, Audacity, Winamp, foobar2000 or Sonos. |

### Construction

Drawn on a **36 × 36 unit grid** with a **4-unit module** (`resona-symbol.svg`, `viewBox 0 0 36 36`).

- **Stroke = gap = core radius = 1 module (4).** Stem, ring and leg share that weight. The diagonal leg is 6 units wide horizontally (4.24 perpendicular), the usual optical compensation so a diagonal does not look thinner than a vertical.
- **Radii follow the harmonic series:** core 4, counter 8, ring 12 = **1 : 2 : 3**. The ring/counter ratio 3 : 2 is a perfect fifth, and counter/core 2 : 1 is an octave.
- **Height splits at the third-harmonic node:** the bowl (ring) is **2/3** of the height (24) and the leg **1/3** (12).
- **The stem** is the ring's left side continued downwards: it leaves the ring tangentially at the ring's centre line, so the outer contour flows without a corner.
- **The leg is at 45°.** Its inner edge lies on the chord through the ring's 9 o'clock point (4, 12) and 6 o'clock point (16, 24), and it lands on the baseline at (28–34, 36).
- **Optical centring:** the R's mass sits left, so in the square artboard the mark sits **1 unit right of geometric centre** (x 4–34).
- All symbol coordinates are integers. Silver is a single path (outer shapes clockwise, counter anticlockwise, non-zero fill) and the core is one `<circle>`.

---

## 2. Wordmark

**`resona`, lowercase.** The capital R already *is* the symbol, so a capitalised wordmark would print two
R's side by side. All caps `RESONA` would share S-O-N with the Sonos wordmark, which the brief rules out.
Lowercase `resona` has no ascenders or descenders, so it forms a calm, even band. It is also quieter and
friendlier, which suits a personal player.

The letters are drawn as outlined paths from the symbol's own vocabulary. No font is involved.

- **x-height 18 = 1/2 of the symbol height. Stroke 3 = 3/4 of the symbol stroke.** The bowls are the symbol's ring at 3/4 scale (outer radius 9 → 9.5 with a 0.5 overshoot, inner 6.5).
- **r and n** have the symbol's signature: the stem flows tangentially into the arch, exactly like the R.
- **a** is the ring plus a full-height stem. **o** is the ring.
- **e and s** end in **45° radial cuts**, echoing the symbol's leg.
- **Spacing** is set optically, not numerically. Gaps between letters are 3 (r→e, under the overhanging arch), 4.5 (e→s, s→o), 5 (o→n) and 6 (n→a, stem to bowl).
- Construction points and radii sit on the half-unit grid. The only non-grid values are the terminal points of the 45° cuts, which are derived (2-decimal precision).

### Horizontal lockup

The symbol is followed by a gap of **12 units** (one ring radius, 1/3 of the symbol height), then the
wordmark centred vertically on the symbol (x-height band y 9–27). Tighter gaps read as "Rresona".
Artwork bounds: `164.5 × 36`.

---

## 3. Colour

The accent appears **exactly once**: the core. Ring, stem, leg and wordmark are never cyan.

| Token | Hex | RGB | Use |
|-------|-----|-----|-----|
| Ink | `#0D0E10` | 13 14 16 | Backgrounds, app-icon tile |
| Graphite | `#16171A` | 22 23 26 | Raised surfaces |
| Silver | `#E6E4DF` | 230 228 223 | Mark and wordmark on dark (15.2 : 1 on Ink) |
| Muted silver | `#A9ABB0` | 169 171 176 | Secondary text, mono recolour |
| Resona Cyan | `#3AD7EA` | 58 215 234 | The core, on dark only (11.1 : 1 on Ink) |
| Deep Cyan | `#0B8FA6` | 11 143 166 | The core, on light (3.4 : 1 on Light: fine for graphics, not for small text) |
| Light | `#F4F3F0` | 244 243 240 | Light backgrounds |
| Ink on light | `#141518` | 20 21 24 | Mark and wordmark on light |
| Hairline | `#2A2C31` | 42 44 49 | App-icon inner border only |

No gradients, glows, shadows, bevels or glass. Colour is always flat.

---

## 4. App icon

`resona-app-icon.svg` is drawn on a **1024 grid**. The symbol's 4-unit module becomes 68 px (×17), so
every coordinate stays an integer.

- Ink tile, corner radius **136 (13.3 %)**: restrained, in Windows 11 style.
- Symbol height **612 / 1024 = 60 %**, optically centred (1 module right of centre, vertically centred).
- Inner hairline: **4 px = 1/256** of the size, `#2A2C31`, for definition on dark taskbars.

Below 40 px the vector icon goes soft, so the small sizes have **hinted masters**:

| Size | Source | Notes |
|------|--------|-------|
| 16 | `resona-app-icon-small.svg` | Hand-hinted pixel master: Ø7 ring, 3×3 core, 1 px stem, 45° leg about 1.5 px wide, a few partial-opacity pixels for roundness. No hairline (sub-pixel at this size). |
| 20, 24 | `resona-app-icon-small-24.svg` | Module 1.5 px. Stem, ring top and baseline snapped to whole pixels (only the diagonal is fractional). Windows 11 uses 24 px on the taskbar at 100 % scaling. |
| 32 | `resona-app-icon-small-32.svg` | Module 2 px. Every edge on the pixel grid, symbol 56 %. |
| 40 and up | `resona-app-icon.svg` | Full icon. |

`build/icon.ico` contains 16, 20, 24, 32, 40, 48, 64, 128 and 256 px (PNG-compressed entries, valid on
Windows Vista and later). The build script parses the ICO back and checks every entry against its PNG
header, and Windows' `IconBitmapDecoder` reads all 9 frames.

**Tray** (`build/tray-16.png`, `build/tray-32.png`): silver `#E6E4DF` monochrome glyph on transparent,
for the dark taskbar. The 16 px glyph uses the pixel master and the 32 px glyph the symbol at module 3 px.
Silver disappears on the **light** Windows taskbar, so `tray-16-ink.png` / `tray-32-ink.png` (`#141518`)
are provided too. Switch between them with `nativeTheme.shouldUseDarkColors`.

---

## 5. Clear space and minimum size

- **Clear space x = ring radius = 1/3 of the symbol height** (12 units at the 36-unit artwork size), on every side of the symbol and of the lockup. Nothing else may enter this area.
- **Minimum size:** symbol 16 px on screen (use the hinted masters up to 32 px) and 6 mm in print. Horizontal logo 96 px wide on screen and 24 mm in print. Below that, use the symbol alone.

---

## 6. Do / don't

**Do**
- Use the supplied files. Silver + Resona Cyan on dark, Ink + Deep Cyan on light.
- Use the mono versions when only one colour is available (single-colour print, embossing, system UI).
- Use the hinted masters at 16–32 px, and keep the clear space.
- Place the mark on flat Ink, Graphite or Light. On images, use a solid plate.

**Don't**
- Make any part other than the core cyan, or add a second accent.
- Use Resona Cyan on light backgrounds (use Deep Cyan).
- Add gradients, glows, drop shadows, bevels, outlines or glass effects.
- Stretch, skew, rotate, mirror or re-proportion the mark, or round off its corners.
- Retype the wordmark in a font, change its letter spacing, or change the symbol–wordmark gap.
- Write the brand mark as `RESONA` or `Resona`. In running text, the name is set as *Resona*.
- Put the symbol inside circles, badges or any container other than the app tile.

---

## 7. Files

```
brand/
  resona-symbol.svg                   main symbol, silver + cyan, transparent
  resona-symbol-dark.svg              same as resona-symbol.svg (dark backgrounds)
  resona-symbol-light.svg             ink #141518 + Deep Cyan
  resona-symbol-mono-dark.svg         all #E6E4DF
  resona-symbol-mono-light.svg        all #141518
  resona-app-icon.svg                 1024 app icon (40 px and up)
  resona-app-icon-small.svg           16 px pixel master
  resona-app-icon-small-24.svg        24 px master (also used at 20 px)
  resona-app-icon-small-32.svg        32 px master
  resona-logo-horizontal-dark.svg     symbol + wordmark for dark backgrounds
  resona-logo-horizontal-light.svg    symbol + wordmark for light backgrounds
  resona-logo-horizontal-mono.svg     single path, fill="currentColor"
  resona-tray-16.svg / -32.svg        tray glyph sources
  brand-sheet.svg / .png              presentation board (generated, see below)
  explorations/                       rejected concepts 01–04, SVG + PNG each
  png/                                symbols @2x (512 px), logos @2x (1200 px wide),
                                      app icon 16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024
build/
  icon.ico, icon.png                  Windows icon (9 sizes) and 1024 px PNG
  tray-16.png, tray-32.png            silver tray glyph (dark taskbar)
  tray-16-ink.png, tray-32-ink.png    ink tray glyph (light taskbar)
src/renderer/src/assets/
  resona-symbol.svg                   currentColor + style="fill:var(--accent, #3AD7EA)" on the core
  resona-wordmark.svg                 wordmark only, currentColor, viewBox 0 0 122.5 19
scripts/build-icons.mjs               regenerates every raster, the brand sheet and the ICO
```

The two app assets have a `viewBox` only, so size them with CSS. `currentColor` and `--accent` only reach
the SVG when it is **inlined** in the DOM (for example a `?raw` import or a React component). They do not
work through `<img src>`.

### Rebuilding

```
node scripts/build-icons.mjs
```

Run it from the project root. It needs only `@resvg/resvg-js`. In order, it:

1. validates every SVG source by rendering it;
2. exports all PNGs;
3. writes and verifies `build/icon.ico`;
4. composes `brand-sheet.svg` from the source SVGs, so the sheet never drifts from the artwork, and renders it.

Sheet labels are Geist (`@fontsource-variable/geist`), converted to outlines at build time. resvg 2.6 cannot load woff2, so the script decodes the woff2 itself with Node's built-in Brotli. Edit the SVG sources, never the PNGs or `brand-sheet.svg`.

---

## 8. For review

- **Pin / magnifier association.** Ring + dot + stem alone could recall a map pin or a magnifying glass. The 45° leg resolves it into an R, and the cyan core makes it read as audio. Check it in real context (taskbar, Start menu, about screen).
- **Lowercase wordmark**, and the decision to keep the wordmark free of cyan.
- **Light-taskbar tray glyphs** (`*-ink.png`) were added beyond the brief, because silver is invisible on the light taskbar.
- **Clearance.** No trademark search has been done. Commission a clearance search for the mark and the name in class 9 before launch.
