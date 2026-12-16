// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
/* A sound card for the tests: takes sound at 48 kHz in real time, with a buffer of its own, and runs dry like a real one.
 * FAKE_DIR: pcm.raw gets what was written, log one line for each write: the time its first frame is heard, its place in
 * pcm.raw in frames, how many. A file FAKE_DIR/busy: the open says EBUSY; FAKE_DIR/stuck: nothing is taken any more. */
#define _GNU_SOURCE
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
enum { OPEN, SETUP, PREPARED, RUNNING, XRUN };
static struct { int st; long cap; double start; long long in; long long total; FILE *raw, *log; } P;
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
static const char *path(const char *n) { static char b[256]; snprintf(b, sizeof b, "%s/%s", getenv("FAKE_DIR"), n); return b; }
static int is(const char *n) { return !access(path(n), F_OK); }
static long queued(void) {
    if (P.st != RUNNING) return (long)P.in;
    long long out = is("stuck") ? 0 : (long long)((now() - P.start) * 48000);
    if (is("stuck")) { P.start = now(); return P.cap; }
    if (out >= P.in) { P.st = XRUN; fprintf(P.log, "xrun %.4f\n", now()); fflush(P.log); return 0; }
    return (long)(P.in - out);
}
int snd_pcm_open(void **p, const char *n, int s, int m) { (void)n; (void)s; (void)m; if (is("busy")) return -EBUSY;
    P.st = OPEN; P.in = 0; if (!P.raw) { P.raw = fopen(path("pcm.raw"), "wb"); P.log = fopen(path("log"), "w"); } fprintf(P.log, "open %.4f uid %d\n", now(), (int)getuid()); fflush(P.log); *p = &P; return 0; }
int snd_pcm_set_params(void *p, int f, int a, unsigned c, unsigned r, int s, unsigned us) { (void)p; (void)s; if (f != 2 || a != 3 || c != 2 || r != 48000) return -EINVAL; P.cap = (long)us * 48 / 1000; P.st = PREPARED; return 0; }
int snd_pcm_start(void *p) { (void)p; if (P.st != PREPARED || !P.in) return -EPIPE; P.start = now(); P.st = RUNNING; return 0; }
long snd_pcm_avail_update(void *p) { (void)p; long q = queued(); return P.st == XRUN ? -EPIPE : P.cap - q; }
int snd_pcm_delay(void *p, long *d) { (void)p; *d = queued(); return P.st == XRUN ? -EPIPE : 0; }
long snd_pcm_writei(void *p, const void *b, unsigned long n) {
    long q = queued(), room = P.cap - q;
    if (P.st == XRUN) return -EPIPE;
    if (room <= 0) return -EAGAIN;
    if ((long)n > room) n = (unsigned long)room;
    fwrite(b, 4, n, P.raw); fflush(P.raw);
    fprintf(P.log, "%.4f %lld %lu\n", now() + q / 48000.0, P.total, n); fflush(P.log);
    P.in += (long long)n; P.total += (long long)n;
    if (P.st == PREPARED && P.in >= P.cap) snd_pcm_start(p);
    return (long)n;
}
int snd_pcm_prepare(void *p) { (void)p; P.in = 0; P.st = PREPARED; return 0; }
int snd_pcm_recover(void *p, int e, int s) { (void)s; return e == -EPIPE ? snd_pcm_prepare(p) : e; }
int snd_pcm_drop(void *p) { (void)p; fprintf(P.log, "drop %.4f %d\n", now(), P.st == XRUN ? 0 : (int)queued()); fflush(P.log); P.st = SETUP; P.in = 0; return 0; }
int snd_pcm_state(void *p) { (void)p; queued(); return P.st; }
int snd_pcm_close(void *p) { (void)p; fprintf(P.log, "close %.4f\n", now()); fflush(P.log); return 0; }
const char *snd_strerror(int e) { return strerror(-e); }
