// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
#ifndef P96_H
#define P96_H
#include <stdint.h>

#define P96_VERSION "0.1.0"
#define RATE 48000          /* the one format between the player and the sound service: 48 kHz, stereo, 16 bit */
#define FRAME_BYTES 4
#define SOUND_SOCKET "/run/p96-player/sound.sock"

/* player -> service: { type, len } and len bytes; service -> player: struct sound_ack, about every 20 ms */
/* FLUSH carries the new generation (u32): what was queued is dropped; PAUSE (u32): 1 holds what is queued, 0 goes on */
enum { SND_PCM = 1, SND_FLUSH = 2, SND_PAUSE = 3 };
struct sound_msg { uint32_t type, len; };
#define SOUND_MAGIC 0x53363950u
/* WAITING: no input to write to; TAKEN: a newer player has the sound, the last word before the socket closes */
enum { SND_WAITING = 0, SND_RUNNING = 1, SND_TAKEN = 2 };
/* played: frames of this generation heard; moving: 1 when more are heard as time goes on, 0 while they wait */
struct sound_ack { uint32_t magic, gen, state, moving; uint64_t played; };

double now_s(void);
int sound_service(int argc, char **argv);
/* names looked up through these servers ("1.2.3.4", "1.2.3.4:53", "[::1]:53") and then public ones; none: the system first */
void dns_servers(char **list, int n);
#endif
