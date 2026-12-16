#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
# Plays the test videos with the built player (build.sh) in the test image. sh player/tests/run.sh [name ...]
set -e
cd "$(dirname "$0")"
docker build -q -t p96-player-test . >/dev/null
MSYS_NO_PATHCONV=1 docker run --rm --init --shm-size=256m -v "$( (cd .. && (pwd -W 2>/dev/null || pwd)) ):/src:ro" p96-player-test python3 /src/tests/test_player.py "$@"
