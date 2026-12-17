# Design: the Paget96 Garage look

Every Paget96 Garage app looks like this (owner, 2026-11-26 16:54 to 16:56: layout B, top tabs; later the same
day: scrolling tabs, the two buttons top right, round ends everywhere). The rule: "Every app interface
must be modern, never as plain as the upstream iDrive apps."

Reference, drawn as the target: ![Reference](design/ui-B-final.png)
(the first version without scrolling tabs and buttons: [ui-B-toptabs.png](design/ui-B-toptabs.png))

The same page drawn by `lib/ui.js` (`node tools/ui_demo.js --write`, the head unit's software path):
![lib/ui.js](design/ui-demo.png)

The other standard pieces, drawn the same way:

| Chart axes and card charts | Info popup |
|---|---|
| ![Charts](design/ui-demo-chart.png) | ![Info popup](design/ui-demo-popup.png) |
| **How to use** | **Settings** |
| ![How to use](design/ui-demo-help.png) | ![Settings](design/ui-demo-settings.png) |

## OS X look (D30)

Since 2026-12-01 every app follows BMW Operating System X as on the iX3 (the owner's mockup, made from frames of
the car's own screens). The look lives in `lib/ui.js`, so every app gets it; the rules:

- **Flat on the background.** `background()` is a deep blue gradient lit softly from above, darker at the edges.
  `card()`, `stat()`, `chart()`, `dualChart()` and `cylinders()` draw no framed tile any more: their label and (i)
  sit on the page, and a thin line (`C.line`) in the gap parts a card from the one left of it or above it
  (`edges()`). `setFlat(false)` gives the faint tile back for a page that needs it. `glass()` is a tile a little
  lighter than the page with small corners and no frame.
- **Icons in two colours.** `drawIcon()` draws the shape in the text colour (white on the dark page) and the part that says
  what it is about in `C.icon`: blue by default, turned with the page when it follows the ambient light or a chosen colour.
  Where the colour is a verdict, pass it twice. Never three dots for a missing icon: a new page gets its own drawing and its
  name in `ICON_OF` (`tests/icons.test.js` fails without it; `node tools/icon_sheet.js` draws them all).
- **The side menu.** Every entry has an icon and a name (`drawIcon()`, the name picks the icon for apps that pass
  only names); the chosen one is light blue (`C.accent`, `#6fb3ff`) on a faint band that fades to the right
  (`listBand()`), with a thin line between the menu and the page.
- **Tabs.** `tabs()` and `textTabs()` draw plain words; the chosen one is light blue with `glowLine()` under it:
  a short accent line and a soft ellipse of light, which slides to a new tab.
- **Choices.** `optionField(cv, x, cy, options, value, onChange, o)` is the car's choice: a dark field
  (`C.field`, corners 3 px) of words, each with a thin line under it, the chosen one white with the glowing line.
  `segmented()` (Settings rows) draws the same, right aligned.
- **Sliders.** `slider(cv, x, cy, w, value, o)`: a thin "-", a thin line with ticks, a white knob with a glow, a
  "+" in a small square with a thin edge, the value in the accent. `stepper()` has the same "-" and square "+".
- **Lists.** `rowTile(cv, x, y, w, h, o)`: a slightly lighter tile (corners 4 px), an icon square on the left,
  the title and a grey line under it, a switch and a square button with a chevron on the right; `outline` for
  an "Add" tile. `squareButton()` is that button alone (also up and down for paging).
- **Values.** `valueBlock()` and `values()`: the name in grey with an icon, the number large in the thin font, the
  unit small and grey, thin lines between the values. `thin()` picks the thin font only where its atlas has
  every letter at that size.
- **The word behind.** `watermark(cv, word, x, y, size)`: the page's state in large faint capitals behind it.
- **Type and corners.** Labels in the regular font, numbers thin, corners 3 to 6 px; buttons have a thin edge.
- **Settings.** A list of sections on the left (`sectionList()`): the app's own rows (one section, or one per
  `row.group`), All apps (the shared settings), Display, Demo, Time and About (the maker, Send a report, the app's log); the chosen section's
  rows on the right, flat, paged with up and down when they do not fit. `settingsShow(name)` opens a section.
- **Popups and dialogs** fit what the screen shows (a zoomed app is narrower), in the page's blue with a thin
  edge and small corners.
- **Sport.** `setSport(true)` tints the page red and the chrome's accent light red, as the car does in Sport.
  Data colours never change (D14).
- **No climate bar.** The bottom of the screen is the app's. The car's status strip at the top stays as it is
  for now (T41).

## OS X, identical (owner, 2026-12-01 19:51: "sve identicno, boje, glow, animacije, koncept ceo")

From 52 photos of the car's own screens (kept privately in Paget96/Company, projects/garage/design/osx-reference,
with a table of what each shows). Where this section and the one above differ, this one wins.

- **Page.** A saturated blue: lighter top left (about #0c5596), deep at the bottom (#052244), a soft light band
  from the top right, and a fine perforated texture (a dot grid at low alpha) over all of it.
- **Text.** Titles and values white; every second line, explanation and value word in mint cyan (`C.sub`,
  about #4fd8d0), never grey. The chosen item (list row, tab, segment, tile) is light cyan (`C.accent`).
- **Tiles.** Bright translucent blue (`C.row`), corners 4 px, no frame, a little lighter at the top. Icon plain
  white on the left, title white, second line mint, and on the right a plain `>` (opens a page), an outward
  arrow (opens elsewhere) or an `i`. A tile that is on (a toggle tile, the active function) is lighter with cyan
  text. Two columns of wide tiles, section headings in mint above groups.
- **Side list.** Icon + name rows parted by thin lines; the chosen row cyan with a short cyan bar at its left;
  a thin scroll line at the list's right edge. The app's `<` and name above it.
- **Tabs.** Words across the top; the chosen one cyan with a glowing underline that slides.
- **Segment rows.** Joined boxes on one dark strip (ECO / COMFORT / SPORT; OFF / AUTO / lamp), each word with a
  thin line under it, the chosen one white with the glowing line. Icon segments the same.
- **Controls.** Pill toggles (cyan track and white knob when on, an outline when off); radio circles (a filled
  dot when chosen); sliders as a thin line with a white knob between boxed `-` and `+`, the value right in mint;
  dropdown rows (title white, value mint below, a small triangle right).
- **Popups.** The page behind blurred and dimmed; a flat lighter blue panel (`C.panel`), title top left, rows
  parted by thin lines, the close `x` outside the panel at its top left, a book icon for help at the top right.
  A smaller dialog (time picker, confirm) sits over a popup; its main button filled cyan, the other plain.
- **Buttons.** Main action filled light cyan with white text; others a tile blue box with white text.
- **Big words.** A page state in huge white bold (READY) with a mint line under it; a mode word as a huge faint
  watermark behind the page (COMFORT).
- **3D models.** Real shaded models, never line drawings: the car (front, rear, side, top view, cabin), seats,
  the cockpit. They stand on a glowing floor ellipse, lit cyan from below, and every one turns with a finger.
- **Nothing is made inside a frame.** A picture of the car is unpacked and put together in short pieces between frames
  (`bake` in `lib/car3d.js`) and sent ahead (`upload` in `lib/render.js`); until it is there the nearest one is drawn. An app
  keeps at most 60 pictures at the renderer. A part that only fades is one picture drawn with `UI.faded`, never one picture a
  step. Measure with `node tools/bench_car3d.js` and `node tools/bench_drift.js` before and after a change.
- **Status.** Good states in green icons (Check-Control OK), warnings amber, the lamp icons in the left strip
  green when on.
- **Motion.** Selections slide (bands, underlines), popups grow from 96 % with a fade, the car slides in over
  half the page with a slanted edge for a warning, values count to their new number.

## Layout (1600 x 520)

| Part | Where | Look |
|---|---|---|
| Background | whole page | vertical gradient (16,18,22) to (6,7,9) |
| App name | top left, x 28, caps centred at y 42 | bold 24, orange, soft orange glow |
| Clock | under the name, x 28, centred at y 70 (owner, 18:26) | bold 17, dim, HH:MM 24 h; each digit in a fixed slot, so a new minute moves nothing (`title()` draws it, `clock()` alone) |
| Tabs | glass bar x 270 to 1170, y 12, 56 high | pills; the selected one filled orange with a glow and dark text, the others dim. Many tabs scroll sideways: the ends fade out, round-ended arrows (left, right) show where there is more, position dots sit under the bar, the selected tab glides into view, and the iDrive knob goes through all tabs |
| Status pill | glass pill 130 x 44, left of the two buttons (x 1250) | a dot and LIVE (green), WAIT (grey) or, while Demo data is On, DEMO (amber, an amber ring; tapping it turns the demo off and the pill glides back to LIVE) |
| How to use, Settings | round glass buttons, r 30, flush right at the title's margin (28 px): Settings centred at x 1542, How to use at 1462; the Settings button's right edge is the content cards' right edge | "?" and a gear in the accent colour, no labels under them; on its own page a button is lit (filled, dark glyph). Both pages are mandatory in every app |
| Hero ring | left column, centre (200, 300), r 150 | dark track, orange arc with glow over 270 degrees, the number large in the middle, a unit line, an uppercase label below. Only where an app has one main number |
| Cards | right of the ring, 3 x 2, 386 x 200, 14 px apart | glass: white 6 % fill, 10 % outline, radius 22; uppercase dim label, big condensed number, small unit, a coloured one-line status, a sparkline on the right |

Status colours: green (70,210,130) ok, amber (255,186,70) warming, orange (255,128,40) accent, dim
(140,148,160) neutral, red bad, blue info. Text (236,240,245).

## lib/ui.js

Built on upstream's kit only (`canvas.js`, `record.js`, `gauges.js`), so it draws through the same
frame surface as every kit widget: the GPU renderer at 60 fps, or the software canvas.

| Call | Draws |
|---|---|
| `background(cv)` | the gradient |
| `title(cv, name)` | the app name with its glow, the clock under it (`{ clock: false }` leaves it out) |
| `tabs(cv, items, sel, { onSelect })` | the tab bar, scrolling when needed; returns the tab rects and adds a touch and knob target per tab. Draw it right after `background()` |
| `nextTab(sel, n, step)` | the next or previous tab, round the end (for an app that turns the knob itself) |
| `header(cv, { status, statusColor, onHelp, onSettings })` | status pill and the How to use and Settings buttons |
| `status(cv, label, note, color)` | LIVE / demo as plain text (a page without the header) |
| `demoBadge(cv, x, cy, on, onOff)` | the DEMO pill on a page without our header (a faded menu, the car's standard layout); tapping it turns the demo off |
| `demoOn(v)`, `demoValue(v)` | the Demo data setting read as on or off: only 'on' is on, never by itself |
| `bar(cv, x, y, w, h, frac, color, key)` | a progress bar with round ends; with a key the fill glides |
| `curve(cv, pts, width, color)` | a smoothed line with round caps and joins |
| `card(cv, x, y, w, h, label, { info, infoIcon })` | a glass card; with `info` a small (i) top right and the whole card opens the info popup (`infoIcon: true`: only the (i), for a card with rows or buttons of its own) |
| `stat(cv, x, y, w, h, { label, value, decimals, unit, sub, color, history, info, minSpan, seq, slots, every })` | a stat card: the number glides, the small chart is a strip under it with its range and time span |
| `ring(cv, cx, cy, r, { value, min, max, text, unit, label, color, scale, target, info })` | the hero ring: the arc and number glide; optional scale and target mark |
| `pill(cv, x, y, text, color, filled)` | a status pill |
| `chart(cv, x, y, w, h, series, { label, info, min, max, yTicks, yUnit, xLabels, legend, note, seq, slots, every, minSpan })` | a chart card with axes: round y numbers with the unit on the top one, x labels, a legend |
| `dualChart(cv, x, y, w, h, xs, left, right, { label, info, xTicks, xUnit, marks })` | a chart card with two y axes (a dyno sheet: power left, torque right), each axis in its series' colour, peak marks with labels |
| `button(cv, x, y, label, onPress, { filled })` | a pill button (glass, or filled for the main action); returns its width |
| `segmented(cv, right, cy, options, value, onChange)` | a segmented choice; the selected pill slides |
| `toggle(cv, right, cy, on, onChange)` | a switch; the knob slides |
| `stepper(cv, right, cy, value, { decimals, unit, onMinus, onPlus })` | minus, the value, plus |
| `infoPopup(cv, info, t)`, `openInfo(info)`, `closeInfo()`, `overlay(cv, t)` | the info popup (below) |
| `dialog(cv, d, t, { a })`, `dialogButton(cv, right, y, label, kind)` | a dialog over the page (confirm, pick, a result): a coloured label, heading, text, note, chips and buttons (`kind` `bad` red for what cannot be undone, `primary` accent); while it is open only its own buttons can be pressed. It fades and scales like the info popup |
| `keyboard({ text, max, hint, id, onKey })`, `keyPress(text, key, max)`, `KEYS` | a keyboard on the screen for a short text, as a dialog's `body`: the field with the text, its cursor and the count (the text smaller as it grows, 24 down to 13), then digits, A to Z, a dash, space and delete, each key a target `id\|key`. `keyPress` is the text after one key: never a space first or two in a row, nothing past `max` |
| `howToUse(cv, topics, sel, t, opts)` | the whole How to use page (below) |
| `settingsPage(cv, appRows, values, onChange, opts)` | the whole Settings page (below); `DISPLAY_SETTINGS`, `DISPLAY_DEFAULTS` |
| `niceRange(lo, hi, n)`, `fmtTick(v, step)`, `wrap(cv, text, size, width)`, `anim(key, target, ms)`, `glide(key, v)` | helpers for new widgets |
| `spark`, `glass`, `glowRoundRect`, `glowArc`, `glowText` | the parts, for new widgets |

## One text size scale, read from the seat

Owner, 2026-12-09 03:16 and 03:28: the same sizes in every app, nothing too small to read from the driver's seat, and the
place to tap grows with the text. A hard rule for every app, every new one too.

- A page asks for any size; `zoom()` draws it at the step of `TYPE` it falls on (`typeSize()`), never smaller. `fitText()` may
  make a line smaller only down to `MIN_TEXT`. A text that does not fit is written shorter or gets a second line.
- A settings row is at least `SET_ROW` high, its name 24, its hint 17. Buttons, switches, the menu's rows and the (i) come from
  `lib/ui.js` with their tap areas; an app's own control is no smaller.
- `node -r ./tools/carframe.js -r ./tools/fits.js tools/<app>_shots.js <folder>` lists every text that is too small, runs out
  of its card, off the screen or over another one. Run it after a change to a page; it must say 0.

## Nothing appears or changes at once

Owner, 2026-12-09 03:20: a page, the 3D car, a light and a change of colour come in with a fade. The colour of the whole app goes
over in about 600 ms (`recolour`), the 3D car is drawn as soon as its first picture is there and fades in. A new part does
the same; no empty place waits for a picture.

## Smooth motion at 60 fps

Owner, 2026-11-26 17:48: every chart, progress bar, ring, number change, popup, tab change and animation
is smooth at 60 fps. Nothing jumps.

- Numbers, rings and bars glide to a new value (the kit's spring, `gauges.smooth`), about 0.08 s behind the car
  (`LIVE_W` in `lib/ui.js`: quicker steps between the car's values, slower feels late). Pass `smooth: false`
  for a value that must show the exact sample.
- Live charts hold still while they fill (owner, 2026-11-26 20:16): give `seq`, the number of the newest
  sample, and `slots`, how many samples the width holds (a stat strip with `seq` holds 60). The time axis is
  fixed from the first frame: now at the right, 5 s of data sit at the right end, never stretched over the
  width. The line moves left continuously with the clock (`every`: ms per sample, measured when not given).
  The value axis starts round around the first values, never narrower than `minSpan` (per unit: about 6 C,
  10 hPa, 0.5 bar), only widens within the minute, and glides over 300 ms when it changes; its numbers are the
  range it goes to, so they change once, not every frame. A chart without `seq` glides its range the same way.
- Moving parts whose speed follows a value (gas dots, a turbo wheel) run on `UI.phase(key, rate)`: speed x time
  is added each frame and a new speed eases in over 300 ms, so a new value never makes them jump. Never draw a
  position as time x speed. `UI.flowRate(rpm)` and `UI.turboRate(rpm, boost)` give the speeds for engine speed
  (owner, 2026-11-26 20:17).
- The selected tab pill slides to the new tab; a segmented choice slides its pill; a switch slides its knob
  and fades its track.
- The info popup fades and scales in and out over about 200 ms.
- Motion is time based, so it looks the same at 15, 30 or 60 fps.

To keep 60 fps on the head unit, everything static is a cached layer, a frame records only what moves,
and the line drawing reuses its point buffers instead of making new arrays every frame. A new widget
follows the same rules.

## Every chart shows its values

Owner, 2026-11-26 17:33: axes with numbers and units on every chart.

- `chart()`: the y axis is rounded out to whole steps of 1, 2, 2.5 or 5 (`yTicks` is about how many), the
  numbers sit left of the grid and the top one carries the unit (`yUnit`, "3 bar"). `xLabels` are spread
  under the plot ("0 s" .. "12 s", "-10 min" .. "now"). Named series get a legend at the bottom or, with
  `legend: 'right'`, in a column on the right with an optional `note` under it.
- `stat()`: the small chart is a strip across the card under the value, with its top and bottom value on
  the left and "-60 s" and "now" under it (`spanLabel`, `nowLabel`). It never zooms in past `minSpan`
  (default 2) or 1 % of the value, so a tiny wobble does not look like a big swing.
- `ring()`: `scale: { step, decimals }` (or a list of values) draws ticks and numbers outside the arc;
  `target` marks a value across the track with a round-ended line.

## The (i) and the info popup

Owner, 2026-11-26 17:35: every card has a small (i) top right. Give a card, stat, chart or ring an `info`:

```js
const info = {
    label: 'Charge air', title: 'The air that goes into the engine',
    text: 'Where it is measured and how it works.\n\nWhy it matters.',   // paragraphs split by a blank line
    note: 'Normal: 10 to 25 °C above the outside air under load.',
    draw: (cv, x, y, w, h, t) => { /* the illustration; t in seconds, so it can animate */ },
};
UI.stat(cv, x, y, w, h, { label: 'Charge air', value: 38, unit: '°C', info: info });
// ... the rest of the page, then, last in the frame:
UI.overlay(cv, t);
```

The whole card is then a touch and knob target. Tapping it opens the popup: the page dimmed, a panel with
the illustration on the left and the label, heading, text and note on the right, a round X and a "Got it"
button, both of which close it. While it is open only those two can be pressed. `infoPopup(cv, info, t)`
draws it directly (fully open), for a preview or an app that keeps its own state. An app that keeps the
popup in its own state passes `onInfo` (a function) instead of `info`; `info.sections` (`[{ head, text }]`)
works in place of `text` and `info.art` in place of `draw`.

Every card in every app gets an `info`: the rule is an (i) on every card, and an (i) that opens nothing
would be a dead control, so the (i) is drawn exactly when there is something to open.

## How to use

`howToUse(cv, topics, sel, t, { title, onSelect, onBack, onSettings })` draws the whole page: a back pill
"How to use" in place of the tabs, the ? button lit, the topics on the left (numbered, the selected one
slides), the topic's illustration in the middle (`topic.draw(cv, x, y, w, h, t)`, animated) and its text
on the right, with a note in amber and, at the bottom, the credit line "Paget96 Garage by Danijel Markov
(Paget96)" that every copy keeps (NOTICE). `topics = [{ title, text, note, draw }]`.

## Settings

`settingsPage(cv, appRows, values, onChange, { title, appLabel, appIcon, sections, onBack, onHelp, onReport, onLog })`
draws the whole page as a list of sections and the chosen section's rows ("OS X look" above). With `onReport` a
"Send a report" button sits in About; it opens
`reportPage(cv, flow, t, opts)` (a `lib/report.js` Flow): what will be sent, line by line, then the QR code
(`lib/qr.js`, dark on white, whole pixels, quiet zone of 4 modules). Every app adds `UI.REPORT_TOPIC` to its
How to use topics.

**Every app is edge to edge** (owner 2026-12-04 21:53): there is no layout setting, and a value an older version
saved under `layout` is ignored. On mgu-render's whole-screen page the side menu starts at the screen's left edge and
its < stands `FULL_PAD` (28) screen px in, the page's own margin. **Standard layout** is only what the kit falls back
to on a screen it has no whole-screen geometry for: the car's own title strip shows the app name and the car's clock
above our picture, so `title()` draws nothing and the tabs and back pill start at the page margin. Every app calls
`UI.attach(ctx)` in `start()`: it hands the kit each target of a Standard frame as a tab so
taps reach our buttons there, lets a finger swipe the tab bar where the kit runs the screen, and orders the
targets so a button on a card is pressed before the card (the kit presses the first target under a finger).

## Settings every app shares

**Hard rule for every app, every new one included** (owner, 2026-12-08). Most of an app's Settings are the same as in every other
Garage app; only what its own pages need is its own.

- The section **All apps** holds Theme (`theme`: Sunrise / sunset, Dark, Light), Follow ambient lighting (`followAmbient`, on by
  default), Colour (`appColour`, ten colours, the theme's blue by default), Steering wheel (`wheelSide`: Left, Right) and Units (`units`).
- The whole app takes the front ambient light's colour. A car that sends none, or Follow switched off: the colour picked. It is
  the same in Dark, Light and Sunrise / sunset, and titles hold 4.5 : 1 on the page in every one of them. Data colours (green,
  amber, red) never change.
- Every picture that shows the driver's side (a door, a seat, a cabin light) asks `UI.rhd()` and mirrors itself when it is true: the car
  does not tell on which side the wheel is.
- They are one choice for all apps, through the notes of `lib/units.js` (`shared()`): a change in one app is taken by the
  others within 30 s and by an app installed later at its first start.
- The note under them says so (`UI.SHARED_NOTE`). It is never left out.
- An app gets all of it by calling `UI.attach(ctx)` and drawing its Settings with `UI.settingsPage()`, with `U.ROW` among its rows.
  Its `app.json` lists `followAmbient` and `units`, `ComfortFunctionIuK.statusAmbientLightInteriorColour` and
  `Vehicle.statusDayNightChangeOver`. An app never draws its own version of these settings.
- Display, Demo, Time, Statistics and About come from the library too.

`tests/ambient.test.js` fails for an app that misses any of this.

The Display card is the same in every app (owner, 2026-11-26 17:39), from `UI.DISPLAY_SETTINGS`. Demo data is Off or On, Off by
default, and nothing turns it on by itself (owner, 2026-11-26 20:20): while it is on, `UI.header({ demo: true, onDemo })` draws the
amber DEMO pill where LIVE sits and every card drawn after it carries a small amber DEMO top right; every app ends its How to use
with `UI.DEMO_TOPIC`.

Values read from the car's units follow one rule in every app (`lib/live.js`, T51). A value read again within 4 s is
shown as it is, so a missed read or two never blanks a card. From 4 s to 15 s it stays on its card, dim, with a small
grey OLD where DEMO would sit (`UI.stat({ old: true })`, never in the demo). After 15 s it is dropped and the card shows
a dash. A unit that answered before and then says nothing for 4 s while it is asked is quiet: it is asked again with
one probe every 5 s instead of with every read, and the app names it in plain words ("The engine unit (DME) stopped
answering"). A value is taken as "this car does not have it" only from a unit that answers; a sleeping or quiet unit
never hides a page or a card for good.

Values the car pushes on its own (`lib/bus.js`) are taken from there. Everything else is read through one batched
reader (`lib/reads.js`): an identifier is read on its own once to learn the length of its reply, then up to eight of
one unit go out in one request, units take turns, a unit that stops answering is held back, and nothing is asked
that no page shows.

Units are one setting for every app (`lib/units.js`, T52): Metric, Metric with psi, Mph with °C, or Imperial. Values are kept in
metric and converted only on the screen. A change made in one app is written as a small note in that app's own data
folder and in /tmp; every app reads the others' notes on start and every 30 s and takes the newest change, so no app
ever writes another app's files. Every app has the Units row (Datalog, Health, Exhaust, Standby, Electric, HUD, Lights, Road Conditions).
A setting that holds a pressure, a volume or a price per volume says so with `measure: 'press'`, `'vol'` or `'perVol'` on
its row: the Settings page then shows it, its options and its steps in the driver's units (psi, US gallons, a price per
gallon) and still stores it metric (`lib/units.js` `rowIn()`); `shown: { step, decimals }` sets the step in the other
unit. The UK keeps litres. Rows that do this: Boost scale and Fuel rail scale (`lib/engine.js` `LIMIT_ROWS`),
Datalog's Boost target, Tyre target and Fuel tank, Health's Tyre warning at and Electric's Fuel price.

Power, Pressure, Torque and Mixture are choices of their own beside Units (`lib/units.js`, T221, T245), shared between
the apps through their own notes the same way, and shown in the All apps section of Settings next to Units
(`lib/ui.js` `settingsSections()`). Values stay stored metric (power in kW); `of(units, power, { press, torque, mix })`
converts them for the screen only.

| Key | Setting | Choices | Default |
|---|---|---|---|
| `powerUnit` | Power | Match speed (hp with mph, kW with km/h) / hp / kW | Match speed |
| `pressUnit` | Pressure | Match units / bar / psi / kPa | Match units |
| `torqueUnit` | Torque | Match units (lb-ft with miles) / Nm / lb-ft | Match units |
| `mixUnit` | Mixture | Lambda / AFR (14.7 at lambda 1 for petrol) | Lambda |

| Key | Setting | Choices | Default |
|---|---|---|---|
| `renderer` | Renderer | GPU (`auto`) / Software | GPU |
| `fps` | Frame rate | Auto (60 touched or moving, else 30) / 15 / 30 / 60 fps | Auto |
| `followAmbient` | Follow ambient lighting | switch | on |
| `appColour` | Colour | Blue, White, Ice, Teal, Green, Yellow, Orange, Red, Pink, Purple | Blue |
| `wheelSide` | Steering wheel | Left, Right | Left |
| `theme` | Theme | Sunrise / sunset, Dark, Light | Sunrise / sunset |
| `demo` | Demo data | Off / On (an old saved Auto reads as Off) | Off |
| `timeZone` | Time zone | Auto, a zone, or a UTC offset (a stepper through the list) | Auto |

**Times shown to the user go through `lib/cartime.js`** (`UI.T`, shipped as `garage_time.js`), never a raw
`new Date()`: the head unit keeps its system time in UTC, so a raw Date is an hour or more off the car's clock
(seen on the owner's car, 2026-11-26 20:12). `T.carTime(ms)` is a Date whose getters give the car's wall clock,
`T.fromCar()` turns such a value back into UTC ms, `T.hhmm(ms)` gives "20:12". Auto is the head unit's own zone
when it keeps one, else Central Europe with summer time; the EU and UK and the US summer time rules are worked
out in code. Each app calls `T.source(() => settings.get('timeZone'))` once. Stored timestamps stay UTC ms.

The entries have the shape upstream apps use for `"settings"` in `app.json` (`key`, `label`, `type`,
`default`, `options`), so an app copies them there, first, and adds its own after them. `hint` is the
line under the name on this page. App rows use the same shape: `type` `choice` (a segmented choice),
`bool` (a switch) or `number` (a stepper through `steps`, or `min`, `max`, `step`, with `unit` and
`decimals`). A missing value shows the default; every control calls `onChange(key, value)`.
`UI.DISPLAY_DEFAULTS` holds the defaults by key.

## Round ends everywhere

Owner, 2026-11-26: every progress bar, arc or ring end and every chart line has fully round ends.
Arcs use the kit's `{ round: true }`, bars are pills (radius h / 2), lines go through `curve()`:
Catmull-Rom smoothing, then `stroke()`, whose segments have round caps, so joins are round too. No
square ends anywhere.

`color` takes a status name (`ok`, `warm`, `accent`, `dim`, `bad`, `info`) or a `#hex`.

**Speed.** The renderer has no blur, so a glow is a halo of 8 stacked shapes with falling alpha.
Everything static (background, title, tab bar per selection, card glass and label, ring track and
label, chart grid) is a cached layer (`gauges.layer`), drawn into a texture once; a frame records only
numbers, sparklines and the ring's arc. `tools/ui_demo.js` reports the recording time of a frame
(about 0.3 ms on a PC for the reference page).

**In an app** the file ships as `garage_ui.js` beside `main.js` (`tools/build.py` copies it):
`const UI = require('./garage_ui');`. Node 8 only syntax.

A widget an app needs goes into `lib/ui.js` and this table, never into one app.

## Follow the ambient light (owner, D11)

The whole page follows the colour of the car's FRONT ambient light (the area around the dashboard), so the screen matches the
cabin: the background, the menu, the cards and the titles are turned from the theme's blue to the light's hue, their brightness
kept (`look.tintDeg`, `tint()`). The dark page itself is then about half as bright (`TINT_DEEP`) and its second lines nearly white:
a red page as bright as the blue one glares in the car and pink text drowns on it. What a car stands in is the light's own colour
(`floorLight()`), not the pale blue turned. `GARAGE_TINT=<degrees>` draws any preview tool in that colour; run `tools/contrast.js`
in 0, 120 and 280 after a change to the palette. **The icons on the home screen keep their own colours** (docs/ICONS.md).

The colour is the car's own, `ComfortFunctionIuK.statusAmbientLightInteriorColour` (`lib/ambient.js`): a hue from 0 to 4094 round
the colour wheel, 4095 for none. Most cars leave the hue empty and name only a place in their own colour menu. Which colour a
place is differs by car and may change with the drive mode, so it is learned once for that place and mode, in one app for all:
from a tap on a colour in Settings, from the front light itself, and while Lights colours the cabin from Lights. Only Lights reads
the light (`readFront()`), one request when something changed, never again in a car where it got no answer: the read holds the
gateway for seconds and hangs some body modules (upstream #197). No other app reads the light modules over LIN.

**Data never changes colour (owner, D14).** Red means the limit or bad, amber warm, green ok; a chart, ring, gauge or status text
keeps its own colours whatever the cabin light is.

Titles are deepened on the light page and lightened on the dark one until they read (4.5 : 1). On by default; without a light, or
with following off, the app's own Colour is used: see [Settings every app shares](#settings-every-app-shares).
