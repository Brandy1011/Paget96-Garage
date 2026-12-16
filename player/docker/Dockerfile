# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
# Build image for p96-player: Ubuntu 18.04 has glibc 2.27, the same as the head unit. FFmpeg and OpenSSL are built here
# from their own release archives, checked against the sums below (ffmpeg's signature was checked too when it was pinned),
# static and cut down to what the player needs: no encoders, no programs, no devices, nothing GPL-only or nonfree.
# udp is in because the TLS part of 8.1.4 does not link without it; the player allows no address to use it.
FROM ubuntu:18.04
ARG FFMPEG=8.1.4
ARG FFMPEG_SHA=8155bdaf6640bfcec206d543a152832d1737a225eb64edf7d9e4f912f0f04bac
ARG NASM=2.16.03
ARG NASM_SHA=1412a1c760bbd05db026b6c0d1657affd6631cd0a63cddb6f73cc6d4aa616148
ARG OPENSSL=3.5.10
ARG OPENSSL_SHA=809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      gcc-8 make libc6-dev perl pkg-config file xz-utils curl ca-certificates zlib1g-dev \
    && ln -sf gcc-8 /usr/bin/gcc && ln -sf gcc-8 /usr/bin/cc && rm -rf /var/lib/apt/lists/*
# the one change to FFmpeg: a server's certificate is always checked, as its next major version does. An option given at
# the open does not reach the parts of an HLS stream, the default does.
WORKDIR /deps
# the nasm of 18.04 is too old for FFmpeg's assembly
RUN curl -sSfLo n.txz https://www.nasm.us/pub/nasm/releasebuilds/$NASM/nasm-$NASM.tar.xz \
    && echo "$NASM_SHA  n.txz" | sha256sum -c && tar xJf n.txz && cd nasm-$NASM && ./configure >/dev/null \
    && make -j"$(nproc)" nasm >/dev/null && install -m755 nasm /usr/local/bin/ && cd .. && rm -rf nasm-$NASM n.txz
RUN curl -sSfLo ssl.tgz https://github.com/openssl/openssl/releases/download/openssl-$OPENSSL/openssl-$OPENSSL.tar.gz \
    && echo "$OPENSSL_SHA  ssl.tgz" | sha256sum -c && tar xzf ssl.tgz && cd openssl-$OPENSSL \
    && ./Configure linux-x86_64 --prefix=/opt/p96 --libdir=lib --openssldir=/nonexistent no-shared no-tests no-docs no-apps \
       no-module no-engine no-legacy no-dso no-async no-comp no-ssl3 no-tls1 no-tls1_1 no-dtls no-srp no-psk no-quic \
    && make -j"$(nproc)" >/dev/null && make install_sw >/dev/null && cd .. && rm -rf openssl-$OPENSSL ssl.tgz
RUN curl -sSfLo ff.txz https://ffmpeg.org/releases/ffmpeg-$FFMPEG.tar.xz \
    && echo "$FFMPEG_SHA  ff.txz" | sha256sum -c && tar xJf ff.txz && cd ffmpeg-$FFMPEG \
    && sed -i 's/#define TLS_VERIFY_DEFAULT 0/#define TLS_VERIFY_DEFAULT 1/' libavformat/tls.h && ! grep -q 'TLS_VERIFY_DEFAULT 0' libavformat/tls.h \
    && PKG_CONFIG_PATH=/opt/p96/lib/pkgconfig ./configure --prefix=/opt/p96 --pkg-config-flags=--static \
       --disable-autodetect --disable-everything --disable-programs --disable-doc --disable-debug --disable-avdevice --disable-avfilter \
       --enable-version3 --enable-openssl --enable-zlib --enable-network --enable-pthreads \
       --extra-cflags="-O2 -fPIE" --optflags=-O3 \
       --enable-protocol=file,http,https,tls,tcp,crypto,data,udp \
       --enable-demuxer=mov,matroska,hls,mpegts,mpegps,avi,flv,live_flv,mp3,aac,ogg,wav,flac,ac3,eac3 \
       --enable-decoder=h264,hevc,vp8,vp9,mpeg4,msmpeg4v2,msmpeg4v3,h263,flv,mpeg1video,mpeg2video,mjpeg,vc1,wmv3 \
       --enable-decoder=aac,aac_latm,mp3float,mp2float,ac3,eac3,dca,opus,vorbis,flac,alac,pcm_s16le,pcm_s16be,pcm_s24le,pcm_f32le,pcm_u8,pcm_alaw,pcm_mulaw,wmav2,wmapro \
       --enable-parser=h264,hevc,vp8,vp9,mpeg4video,mpegvideo,mpegaudio,aac,aac_latm,ac3,dca,opus,vorbis,flac,mjpeg,vc1,h263 \
       --enable-bsf=h264_mp4toannexb,hevc_mp4toannexb,aac_adtstoasc,vp9_superframe_split,extract_extradata,mpeg4_unpack_bframes \
    && make -j"$(nproc)" >/dev/null && make install >/dev/null && cp COPYING.LGPLv3 /opt/p96/ && cd .. && rm -rf ffmpeg-$FFMPEG ff.txz
WORKDIR /src
