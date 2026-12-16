#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
# Builds the image and the player in it: player/build/p96-player. Needs Docker.
set -e
cd "$(dirname "$0")"
docker build -q -t p96-player-build docker
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/src" p96-player-build make check
