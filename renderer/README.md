<!-- SPDX-License-Identifier: GPL-3.0-only -->
<!-- Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage. See NOTICE. -->

# p96-renderd: the Paget96 Garage renderer

The GPU renderer for Paget96 Garage apps on the iDrive 7 head unit. An app does not draw pixels itself: it
records its drawing (rectangles, arcs, lines, text) and sends that list over a socket. The renderer draws it
with OpenGL ES on the head unit's GPU, in step with the screen, at up to 60 frames a second.

It starts from the renderer that idrive7-apps ships (`kit/renderd`, which is mgu-render by Robert Nisipeanu
and IterioDev, built from earlier work by cauliflowermossgrape). It speaks the same protocol, so every app
that runs on that renderer runs on this one unchanged. On top of it we fix what gets in our way and add what
our apps need. The plan, phases and reasons are kept by the owner; this file says what is here now.

**Status: a test tool in the MGU Store, optional.** It builds and its tests pass on a PC; it has not yet run on a head
unit. The Store lists it from this repository (`mgu-repo.json`, `tools`) as "Paget96 Garage renderer (test)". Nothing
requires it: Paget96 Garage apps use it when it runs and the renderer they always used when it does not.

## How the apps find it

`lib/render.js` (shipped in every app as `garage_render.js`) puts the Store's renderer first in the kit's list and
ours right after it (2026-11-26: on the owner's car no page tap arrived with ours first):

1. the Store's `mgu-render` at `/run/mgu-render/render.sock`;
2. `p96-renderd` at `/run/p96-renderd/render.sock`, when installed and running;
3. the rest of the kit's list (the community socket);
4. software drawing in the HMI's image when no renderer answers.

A socket file nobody listens on (a stopped renderer) passes to the next one. On a car without p96-renderd nothing
changes. An app that fell to a later socket (the renderer ahead restarted, as on each Store update of it) goes back
once something has listened on the one ahead for 5 s, held off 30 s and then 2 min if it is refused straight away,
and stays after the third time. `tests/render.test.js` checks these cases with real sockets.

## The Store tool

`prebuilt/` is what the head unit installs (`/var/opt/p96-renderd/current/`): the head unit binary, `p96-renderd.conf`,
the foreground gate, the licences, our systemd unit `p96-renderd.service` (wanted by `oapcontroller.service`) and
`SOURCE_SHA256`, the fingerprint of the sources the binary was built from. After a change in `src/` (or `docker/`,
`protocol/`, `Makefile`), build in Docker (below), then `python3 tools/prebuilt.py make`; `python3 tools/prebuilt.py
check` (run by `tests/renderer_tool.test.js`) fails while the binary is older than its sources.

What installing it does, and what removing it undoes: one unit, its files under `/var/opt/p96-renderd`. No drop-in in
another program's unit, no install script, no HMI page template (`embed = 0`), no controller gate library (it uses
the one another tool installed, if any), no community socket. It does not say it "provides a renderer", so the Store
never lets the Store's own renderer be removed because of it. While it runs it holds a socket in `/run/p96-renderd`
and, only while one of our apps claims touch, the nft table `p96_render`; the unit removes that table when it stops.
After five starts in ten minutes it stops trying, and the apps draw through the Store's renderer. The unit counts
them itself (`/run/p96-renderd.starts`), because the Store's deploy replaces every tool unit's start limit with 20
starts in ten minutes.

## What is different from the upstream renderer

| | upstream (idrive7-renderd) | p96-renderd |
|---|---|---|
| Name and socket | `mgu-renderd`, `/run/mgu-renderd/renderd.sock` | `p96-renderd`, `/run/p96-renderd/render.sock` |
| Compositor ids | layers `0x4d470000` + slot | layers `0x50390000` + slot, surfaces `0x50390100` + slot (`layer_base`) |
| Touch divert | table `idrive7_render`, port 30572 | table `p96_render`, port 30574 |
| Other renderers' sockets | links the community socket and display-bridge's to itself | takes neither: it runs beside the others and serves only apps that connect to it |
| System popups | hides only for the camera surfaces (`yield_surfaces`); everything else relies on the app hearing "focus lost" | **popup watch**: every other program's surface that comes up over the app area is noticed, logged with its process, and (with `popup_watch = yield`) our layers step back while it is up |
| In-page drawing (embed) | the page box (`LT_State_A4A_WelcomeApp`, surface 0x500) | the whole screen only (`embed_full_only`): mgu-store PR 382's `LT_State_A4A_StockExchange` for our own surface 0x50390501, added by `p96-renderd-hmi.sh` to the widget copy the Store renderer mounts (no mount of its own, nothing when the Store renderer mounted none or has its own whole-screen template, out after two unhealthy HMI starts). The page box stays the Store renderer's |
| HMI popup or menu over an app | touch and the controller stay with the app | the foreground gate reports the app `covered`; its layer steps back, touch and the controller go to the HMI |
| HMI still starting | a gate instance that failed is never watched again | tried again every 5 s; an instance that becomes available is read at once |
| Slow nft | the render loop waits for it (the guard may kill the renderer) | nft runs beside the loop; the rule comes out without a file in `/tmp` |

Everything else (drawing, the protocol and its three dialects, touch routing, the controller, video, pictures, the
frame cap) is upstream's code as it was at idrive7-apps commit `54f9f748`. [COMPARISON.md](COMPARISON.md) lists the
problems reported about mgu-store's renderer and how ours stands on each.

## P9: what only our renderer draws

An app asks for our extensions with one more field in its HELLO (`p96=1` beside `proto=mgu-render/1`; other
renderers ignore it). p96-renderd answers `P9_READY` (0x50390101: version, what it can do) before READY
(`src/proto.h`). Only a connection that got it is sent the new drawing ops; every other renderer, and every cached
layer, gets the kit's own ops as before (`lib/render.js`).

| Op | What |
|---|---|
| `OP_P9_POLY` (0x50390011) | a polyline in one op: round caps and round joins, and a see-through line is not darker where its segments meet (each pixel belongs to the nearest segment). Every `stroke` and `polyline` of the kit, `lib/ui.js` and the apps goes this way on our renderer |
| `OP_P9_RCLIP` (0x50390012) | what follows is clipped to a rounded rectangle, until `OP_NOCLIP` |
| same frame (cap 4) | a frame that repeats the one on screen is not drawn again; its TICK still comes |

![The kit's lines (top) and P9 (bottom), drawn by p96-renderd](media/p9-compare.png)

Made with `node test/p9_session.js` and `--replay` (below); `test/test_p9.c` checks the joins, the clip and the glyph
pages on Mesa.

**Performance overlay:** Settings, Display card, "Performance overlay" (off by default) shows at the page's bottom
left the frames the app sends a second, the renderer's fps and its ms a frame, and which renderer draws.

## The popup watch

The problem: the renderer puts an app's picture on its own compositor layer, on top of the whole screen. The
HMI's own popups (the favourite buttons, volume, notifications, Android Auto banners, calls) are drawn below
it, so the app covers them. The kit hides the picture only when the HMI says the app's screen lost focus, and
most of these popups never say that.

Two things now cover this, each for a different kind of popup:

- **Popups that take the input** (a check control message, the header menu, the voice assistant, a screen opened
  from there): the HMI takes the focus from the app's states. The foreground gate follows that focus and reports
  the app `covered` once none of its states had it for 150 ms; the renderer then takes the app's layer off, and
  touch and the controller go back to the HMI with it, until the focus comes back.
- **Popups that do not take the input** (volume, notifications, very likely the favourite buttons): the popup
  watch below.

What the watch does (`src/popup.c`, wired in `src/main.c`):

- The compositor tells the renderer about every surface (every window) on the screen. The watch follows each
  one that is not a renderer's own, the HMI's own page, or a camera surface (those have `yield_surfaces`).
- The surfaces that exist when the renderer starts are the scene. One that is visible then (the HMI's page,
  the background) is not a popup until it has hidden once.
- A surface that turns visible later, or a new surface that appears, with a size, over the app area, is a
  popup while it is up.
- A popup that stays up longer than `popup_max_ms` (20 s) is taken for a screen of its own and stops counting,
  so nothing can keep the apps hidden for good.

Settings (in `p96-renderd.conf`, or `-s key=value`):

| Key | Values | What |
|---|---|---|
| `popup_watch` | `off`, `log`, `yield` | `log` writes `popup: surface 0x... (process) up at x,y wxh` to the journal; `yield` also hides the layer apps while a popup is up. Built-in: `off`; `p96-renderd.conf`: `log` |
| `popup_max_ms` | ms, 0 = no limit | longer up than this: not a popup |
| `popup_ignore` | surface ids | never taken for a popup |
| `layer_base` | a multiple of 0x10000 | our layer ids; surfaces are `layer_base + 0x100` |
| `local_conf` | a file | this car's own settings, same format, read last (`/var/opt/p96-renderd/p96-renderd.local.conf`): an update replaces `p96-renderd.conf` but leaves this file, so a value set on the car survives. Absent is fine; a bad line is logged and skipped (mgu-store PR 125) |

**What it cannot do:** a popup that the HMI draws inside its own page (one surface for the whole HMI) is not a
surface of its own, so no renderer can see it come and go. Which popups are which is only known from the car:
run with `popup_watch = log`, open each popup, and read `journalctl -u p96-renderd | grep popup`. Popups that
show up there can be handled with `yield`; the rest need in-page drawing (embed).

## Build

Needs Docker. The head unit is x86-64 with glibc 2.27, so the build runs in Ubuntu 18.04:

```sh
cd renderer
docker build --platform linux/amd64 -t p96-renderd-build docker
docker run --rm --platform linux/amd64 -u $(id -u):$(id -g) -v $PWD:/src p96-renderd-build make
docker run --rm --platform linux/amd64 -u $(id -u):$(id -g) -v $PWD:/src p96-renderd-build make check-target
# build/p96-renderd, build/mgu-inputgate.so, build/ivi-probe
make test      # all unit tests in Ubuntu 24.04 with Mesa's software GPU, the popup watch included
```

`make test` runs upstream's tests (protocol dialects, touch, sockets, video, ramps, the foreground gate, the
JS client, the page-template script, embed buffers against a mock HMI) and ours (`test/test_popup.c`: the
popup rules and the settings; `test/test_gate_watch.js`: the gate's retry, its read on availability and the
covered report, on a mock SOME/IP; `test/test_gate_iface.js`: where the gate finds the HMI's interface; in
`test/test_touch.c`, a slow nft and an nft that leaves no table). Upstream's byte-for-byte replay against the original renderers needs their
sources in `test/reference/`, which are not here, so it is skipped.

## Draw without a car

A recorded app session can be drawn on a PC, exactly as the GPU would draw it:

```sh
docker run --rm -u $(id -u):$(id -g) -v $PWD:/w -w /w -e LIBGL_ALWAYS_SOFTWARE=1 -e EGL_PLATFORM=surfaceless \
    mgu-render-test build/host/mgu-render --replay session.bin --out frame.pam [--raw frames.rgba]
```

`test/sessions/` has recorded sessions to try (`zcat` them first).

## Partial redraw

Each app asks for it for its own surface: Settings, Display, "Draw only what changed (beta)", On by default
(owner 2026-12-02 03:25), puts `p96draw=partial` in its HELLO (`lib/render.js`); Off leaves the field out and
`partial_redraw` in the conf decides (0, whole frames). With it a frame redraws only what changed.
`src/damage.c` hashes every 32 px tile from the ops that touch it (their words, the transform, opacity, clip
and the version of any layer or image they draw) and compares it with the frame before. A video, a new size or
an atlas or ramp message redraws the whole frame. The changed tiles become one rectangle; the renderer asks EGL
how old the back buffer is (`EGL_EXT_buffer_age`), redraws the union of the last frames' rectangles under a
scissor and swaps with that damage (`eglSwapBuffersWithDamageKHR`), and an embed buffer reports it through
`wl_surface_damage_buffer`. Without buffer age, or with an unknown age, it draws whole frames as before. The start
log says which of these the unit has, and the stats line adds how much of the screen was redrawn.

`test/test_damage.c` checks the tile maths. `--replay session.bin --out frame.pam --partial` draws every frame of a
session whole and partly into two buffers and compares every pixel (exit 1 on a difference), with the time of each.
`node tools/gpu_session.js <app> session.bin [frames per page] [pages]` records a Garage app with its demo values.

`sh tools/status.sh`, copied to the head unit and run in an SSH shell, lists the renderer services, their processes,
every renderer socket and the process that holds it (the controller's `@mgu-renderd-ccu` too), the graphics driver,
the GL line of the start and the newest stats, controller and warning lines. It only reads: nothing is started,
stopped or written. Stats lines are measured frames; a software GL in the GL line means the CPU draws.

`node renderer/tools/bench_host.js [--scene gauge|idle] [--seconds 5]` runs on a PC: the kit's client on a local socket
to a stand-in renderer that takes a frame at most 60 times a second. It prints frames taken a second, the time from a
tick to the next frame, JS ms and bytes a frame, and how many frames were the same as the one before. These are host
figures only: nothing is drawn and no GPU is used, so they never say what the car shows; the car's rate is its stats line.

## Files

| | |
|---|---|
| `src/` | the renderer (C, GLES2). `popup.c` and `popup.h` are ours; `main.c` and `config.c` carry our changes |
| `p96-renderd.conf` | our settings (only what differs from `mgu-render.conf`, which lists every key) |
| `js/` | the foreground gate, the page template maker and the JS client, as upstream |
| `systemd/`, `inputgate/`, `protocol/`, `tools/`, `docker/` | as upstream |
| `README.upstream.md`, `README.mgu-render.md`, `PROTOCOL.md`, `CHANGELOG.upstream*.md` | upstream's documentation, kept for reference |

## Licence

This folder is GPL-3.0. Upstream's renderer is GPL-3.0-or-later (`LICENSE`), Copyright (C) 2026 Robert
Nisipeanu and IterioDev; the parts it took from idrive7-apps' first renderer are also MIT
(`LICENSE.mgu-renderd`, Copyright (c) 2026 cauliflowermossgrape); the Wayland ivi protocol files are MIT
(DENSO, BMW Car IT, notice in each file); the controller gate's vsomeip headers are MPL-2.0. Our changes and
our files are GPL-3.0-only with the terms in the repository's NOTICE. Their notices stay in every file.
