# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
# In the build image (player/README.md): make, make check. FFmpeg and OpenSSL are in /opt/p96, static.
D ?= /opt/p96
B ?= build
PKG = PKG_CONFIG_PATH=$(D)/lib/pkgconfig pkg-config --static
FF = libavformat libavcodec libswresample libswscale libavutil
CFLAGS = -std=gnu11 -O2 -g0 -Wall -Wextra -Wno-missing-field-initializers -Werror -fPIE -fstack-protector-strong -D_FORTIFY_SOURCE=2 $(shell $(PKG) --cflags $(FF))
# the head unit has no /lib64, its loader is in /lib
LDFLAGS = -pie -Wl,--dynamic-linker=/lib/ld-linux-x86-64.so.2 -Wl,-z,relro,-z,now -Wl,--gc-sections -Wl,--exclude-libs,ALL -s
OBJ = $(patsubst src/%.c,$(B)/%.o,$(wildcard src/*.c))

$(B)/p96-player: $(OBJ) Makefile
	$(CC) $(LDFLAGS) -o $@ $(OBJ) -L$(D)/lib $(patsubst -lz,-l:libz.a,$(shell $(PKG) --libs $(FF))) -lpthread -ldl -lm
$(B)/%.o: src/%.c src/p96.h src/line.h | $(B)
	$(CC) $(CFLAGS) -c -o $@ $<
$(B):
	mkdir -p $@
check: $(B)/p96-player
	sh tools/check_target.sh $<
clean:
	rm -rf $(B)
.PHONY: check clean
