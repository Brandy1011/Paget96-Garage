# p96-player

**Paget96 Garage by Danijel Markov (Paget96).** The player behind the app [Video](../apps/p96_video/README.md): it opens an
address or a file, decodes it, gives the picture to the Garage renderer and the sound to the car. A Store tool of its own
(`prebuilt/component.json`), installed with Video.

| Part | What it does |
|---|---|
| `p96-player` | the player: one process per video, a child of the app. FFmpeg and OpenSSL are inside it |
| `p96-player --sound-service` | the same program as a small service (`p96-player-sound.service`): it takes the player's sound and writes it to the head unit's media channel, because an app may not open the sound device |
| `p96-ytdlp.py`, `yt-dlp`, `qjs` | YouTube: the official yt-dlp, run by the Store's Python, with the car's internet for its name lookups; qjs is the JavaScript engine it needs |
| `cacert.pem` | the certificate list: every https server is checked |

## How the app speaks to it

One JSON object per line; stdin to the player, stdout from it. The end of stdin ends the player.

| To the player | |
|---|---|
| `{"cmd":"picture","on":true}` | the picture on or off; off until the app allows it (only parked) |
| `{"cmd":"open","url","at","audio","ua","dns"}` | play from `at` seconds; `audio`: the sound at its own address; `ua`: the User-Agent; `dns`: up to 4 servers |
| `pause`, `resume`, `{"cmd":"seek","at"}`, `stop` | |

| From the player | |
|---|---|
| `{"ev":"video","path","w","h"}` | the frame file in /dev/shm, for the renderer ([PROTOCOL.md](../renderer/PROTOCOL.md), Video) |
| `playing` (`dur`, `live`), `pos` (`at`, once a second), `paused`, `stall`, `end` | |
| `{"ev":"sound","on"}` | the sound plays; `false`: the service does not answer |
| `{"ev":"error","why","net"}` | it cannot go on; `net`: because of the connection |

Only http, https and local files are opened, and a list from the internet can not name a local file. The decoded picture is
at most 1920 x 720, the screen. The service opens the sound device only while something plays, sets no volume, runs as nobody, and waits
quietly when there is no sound device: a unit that fails could restart the head unit.

## Build

Docker is all it needs. The image downloads the sources of FFmpeg, OpenSSL and nasm by address and sha256.

```sh
sh player/build.sh                          # player/build/p96-player, checked against the head unit (glibc 2.27, x86-64)
sh player/tests/run.sh [name ...]           # plays the test videos, with a sound device that writes down what it hears
python3 player/tools/prebuilt.py make       # into prebuilt/, what the Store installs
node tests/player_tool.test.js
```

A new yt-dlp: change its address and sha256 in `tools/prebuilt.py`, download it, run `make` with its folder, raise the
version in `component.json`, `src/p96.h` and Video's `requires`.

## Licence

GPL-3.0-only with the terms in the repository's [NOTICE](../NOTICE), which also names the works of others inside; their
licenses are in [LICENSE.third-party](LICENSE.third-party). To use another FFmpeg, change it in `docker/Dockerfile` and build.
