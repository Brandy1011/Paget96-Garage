# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
# Where tests/run.sh runs the player: the glibc of the head unit, its loader in /lib, ffmpeg to make the test videos,
# and a libasound.so.2 of our own (fake_asound.c) that plays in real time and keeps what was heard and when.
FROM p96-player-build
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg python3 openssl libasound2 \
    && rm -rf /var/lib/apt/lists/* && ln -s /lib64/ld-linux-x86-64.so.2 /lib/ld-linux-x86-64.so.2 \
    && groupadd -g 917 mgu_alsa && groupadd -g 1200 tm_oap_app && useradd -u 1201 -g 1200 app
COPY fake_asound.c /opt/fake/
RUN gcc -std=gnu11 -O2 -Wall -Werror -shared -fPIC -Wl,-soname,libasound.so.2 -o /opt/fake/libasound.so.2 /opt/fake/fake_asound.c -lpthread
COPY media.sh /opt/
RUN sh /opt/media.sh /media
