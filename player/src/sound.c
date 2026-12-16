// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
/*
 * The sound service: p96-player --sound-service, started at boot by p96-player-sound.service. An app may not open the
 * car's audio inputs, so the player hands its sound over a socket and this program writes it to the one input the car
 * has for it (ALSA, SmartX). It makes its socket as root, gives root up for good before it touches any audio (an input
 * opened as root leaves a lock only root can take, and CarPlay stays silent), and then only waits. It opens the input
 * when a player connects and closes it when the player goes: nothing is held while no video plays.
 *
 * It never sets a volume and never chooses who is heard: that is the car's audio manager, asked by the app.
 * When the input cannot be had (busy, or not there) the sound is thrown away at the speed it would be heard, so the
 * player's clock and the picture go on, and the input is tried again each second.
 */
#define _GNU_SOURCE
#include "p96.h"
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <grp.h>
#include <poll.h>
#include <pthread.h>
#include <pwd.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <unistd.h>

#define PCM_NAME "plug:smartx:CarLifeMedia_CF_48_STEREO"
#define PCM_LOCK "/run/smartx/smartx_CarLifeMedia_CF_48_STEREO_p.lock"
#define BUFFER_US 64000
#define RING (RATE / 2)      /* half a second at most waits here */
#define OPEN_S 0.7           /* a new player's sound waits this long for the input to open, then it goes by */
#define LOW (RATE / 50)      /* under 20 ms left in the input: silence is added, so it never runs dry */

typedef void snd;
static struct {
    int (*open)(snd **, const char *, int, int);
    int (*params)(snd *, int, int, unsigned, unsigned, int, unsigned);
    long (*writei)(snd *, const void *, unsigned long);
    long (*avail)(snd *);
    int (*delay)(snd *, long *);
    int (*recover)(snd *, int, int);
    int (*drop)(snd *);
    int (*prepare)(snd *);
    int (*start)(snd *);
    int (*state)(snd *);
    int (*close)(snd *);
    const char *(*err)(int);
} A;
static int alsa_load(void) {
    void *l = dlopen("libasound.so.2", RTLD_NOW);
    if (!l) { fprintf(stderr, "p96-player-sound: %s\n", dlerror()); return 0; }
#define F(f, s) if (!(*(void **)&A.f = dlsym(l, s))) { fprintf(stderr, "p96-player-sound: no %s\n", s); return 0; }
    F(open, "snd_pcm_open") F(params, "snd_pcm_set_params") F(writei, "snd_pcm_writei") F(avail, "snd_pcm_avail_update")
    F(delay, "snd_pcm_delay") F(recover, "snd_pcm_recover") F(drop, "snd_pcm_drop") F(prepare, "snd_pcm_prepare")
    F(start, "snd_pcm_start") F(state, "snd_pcm_state") F(close, "snd_pcm_close") F(err, "snd_strerror")
#undef F
    return 1;
}

static const char *pcm_name = PCM_NAME;
static char said[200];
static void say(const char *what, const char *why) {    /* the same line once, not each second */
    char t[200];
    snprintf(t, sizeof t, "%s%s%s", what, why ? ": " : "", why ? why : "");
    if (!strcmp(t, said)) return;
    memcpy(said, t, sizeof said);
    fprintf(stderr, "p96-player-sound: %s\n", t);
}

/* the input is opened on a thread of its own: the first open after a boot can take most of a minute */
static struct { pthread_mutex_t m; int busy; snd *got; double next; } O = { .m = PTHREAD_MUTEX_INITIALIZER };
static void *opener(void *arg) {
    (void)arg;
    snd *p = NULL;
    struct stat before, after;
    int had = !stat(PCM_LOCK, &before), e = A.open(&p, pcm_name, 0 /* playback */, 1 /* not blocking */);
    if (!e) {
        e = A.params(p, 2 /* S16_LE */, 3 /* interleaved */, 2, RATE, 1, BUFFER_US);
        if (e) e = A.params(p, 2, 3, 2, RATE, 1, BUFFER_US * 2);
        if (e) { A.close(p); p = NULL; }
    } else p = NULL;
    /* a lock file this open made is for the car's own programs too; one that was there is theirs and stays as it is */
    if (!had && !stat(PCM_LOCK, &after) && after.st_uid == geteuid() && (after.st_mode & 0777) != 0660 && chmod(PCM_LOCK, 0660)) say("lock", strerror(errno));
    if (e) say("the input does not open", A.err(e)); else say("the input is open", NULL);
    pthread_mutex_lock(&O.m);
    O.got = p; O.busy = 0; O.next = now_s() + 1;
    pthread_mutex_unlock(&O.m);
    return NULL;
}

static int16_t ring[RING * 2];
static unsigned head, fill;            /* frames */
static uint64_t written, silence;      /* this generation: the player's frames written, silent frames since the last of them */
static uint32_t gen;
static snd *pcm;
static double virt_at, moved_at, wait_to, got_at;
static int held;                       /* the player is paused: what waits stays, silence goes out */

static void take(unsigned n) { head = (head + n) % RING; fill -= n; written += n; }
static void pcm_close(void) { if (pcm) { A.drop(pcm); A.close(pcm); pcm = NULL; } }

static uint64_t played(void) {
    long d = 0;
    if (!pcm || A.delay(pcm, &d) || d < 0) return written;
    uint64_t wait = (uint64_t)d > silence ? (uint64_t)d - silence : 0;
    return written > wait ? written - wait : 0;
}
/** What the input takes now; without one the sound goes by at its own speed. */
static void pump(void) {
    static const int16_t quiet[LOW * 2];
    double t = now_s();
    if (held) virt_at = t;
    if (!pcm) {
        if (held || t < wait_to) { virt_at = t; return; }
        unsigned n = (unsigned)((t - virt_at) * RATE);
        if (n > fill) { n = fill; virt_at = t; } else virt_at += (double)n / RATE;
        take(n);
        return;
    }
    long room = A.avail(pcm);
    if (room < 0) {
        if (A.recover(pcm, (int)room, 1)) { say("the input went", A.err((int)room)); pcm_close(); virt_at = t; return; }
        room = A.avail(pcm);
    }
    while (room > 0 && fill && !held) {
        unsigned n = RING - head;
        if (n > fill) n = fill;
        if ((long)n > room) n = (unsigned)room;
        long w = A.writei(pcm, ring + head * 2, n);
        if (w == -EAGAIN) break;
        if (w < 0) { if (A.recover(pcm, (int)w, 1)) { say("the input went", A.err((int)w)); pcm_close(); virt_at = t; } return; }
        if (!w) break;
        take((unsigned)w); room -= w; silence = 0; moved_at = t;
    }
    long d = 0;
    if ((!fill || held) && room > 0 && (A.state(pcm) == 2 /* prepared: not started while its first sound is still coming in */ ? t - got_at > 0.04 : A.delay(pcm, &d) || d < LOW)) {
        long w = A.writei(pcm, quiet, (unsigned long)(room < LOW ? room : LOW));
        if (w > 0) { silence += (uint64_t)w; moved_at = t; }
        if (A.state(pcm) == 2) A.start(pcm);
    }
    if (t - moved_at > 0.25 && fill && !held) {         /* the input stopped taking sound: let it go by, and after 3 s open it anew */
        unsigned n = (unsigned)((t - virt_at) * RATE);
        take(n > fill ? fill : n);
        if (t - moved_at > 3) { say("the input stopped taking sound", NULL); pcm_close(); }
    }
    virt_at = t;
}

static gid_t groups[8];
static int add_group(const char *name, int n) {
    struct group *g = getgrnam(name);
    if (!g) return n;
    groups[n] = g->gr_gid;
    return n + 1;
}
/** Root is for the socket only. No way back is left: the uid is set last and for all three. */
static int give_up_root(const char *user) {
    if (geteuid()) return 1;
    struct passwd *p = getpwnam(user);
    if (!p || !p->pw_uid) { fprintf(stderr, "p96-player-sound: no user %s\n", user); return 0; }
    uid_t uid = p->pw_uid; gid_t gid = p->pw_gid;
    int n = add_group("audio", add_group("mgu_alsa", 0));
    if (n) gid = groups[0];
    if (setgroups((size_t)n, groups) || setresgid(gid, gid, gid) || setresuid(uid, uid, uid) || !setuid(0)) { fprintf(stderr, "p96-player-sound: still root\n"); return 0; }
    return 1;
}
/** Nothing to do, for good: a unit that fails could restart the head unit (F341). The socket goes, so a player knows. */
__attribute__((noreturn)) static void idle(int ls, const char *sock, const char *why) {
    fprintf(stderr, "p96-player-sound: %s, waiting\n", why);
    if (ls >= 0) close(ls);
    unlink(sock);
    for (;;) pause();
}

int sound_service(int argc, char **argv) {
    const char *sock = SOUND_SOCKET, *user = "nobody", *group = "tm_oap_app";
    for (int i = 2; i + 1 < argc; i += 2) {
        if (!strcmp(argv[i], "--socket")) sock = argv[i + 1];
        else if (!strcmp(argv[i], "--pcm")) pcm_name = argv[i + 1];
        else if (!strcmp(argv[i], "--group")) group = argv[i + 1];
    }
    signal(SIGPIPE, SIG_IGN);
    struct sockaddr_un a = { .sun_family = AF_UNIX };
    snprintf(a.sun_path, sizeof a.sun_path, "%s", sock);
    int ls = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    unlink(sock);
    umask(0177);
    if (ls < 0 || bind(ls, (struct sockaddr *)&a, sizeof a) || listen(ls, 4)) idle(ls, sock, strerror(errno));
    struct group *g = getgrnam(group);
    if (g && chown(sock, (uid_t)-1, g->gr_gid)) fprintf(stderr, "p96-player-sound: chown %s\n", strerror(errno));
    chmod(sock, 0660);               /* the apps' group, nobody else */
    if (!give_up_root(user)) idle(ls, sock, "not safe to go on");
    umask(0007);
    if (!alsa_load()) idle(ls, sock, "no ALSA");
    fprintf(stderr, "p96-player-sound " P96_VERSION ": ready\n");

    int c = -1;
    struct sound_msg m; unsigned mgot = 0, left = 0, odd = 0;
    uint8_t part[FRAME_BYTES];       /* a frame cut by the socket */
    double acked = 0;
    for (;;) {
        struct pollfd pf[2] = { { .fd = ls, .events = POLLIN }, { .fd = c, .events = fill < RING ? POLLIN : 0 } };
        poll(pf, c >= 0 ? 2 : 1, c >= 0 ? 5 : -1);
        if (pf[0].revents & POLLIN) {
            int n = accept4(ls, NULL, NULL, SOCK_CLOEXEC | SOCK_NONBLOCK);
            if (n >= 0) {            /* the newest player is the one on the screen */
                if (c >= 0) { struct sound_ack k = { SOUND_MAGIC, gen, SND_TAKEN, 0, 0 }; if (send(c, &k, sizeof k, MSG_NOSIGNAL) < 0) say("the old player", strerror(errno)); close(c); }
                c = n; mgot = left = odd = 0; head = fill = 0; written = silence = 0; gen = 0; held = 0;
                virt_at = moved_at = now_s(); wait_to = virt_at + OPEN_S;
                said[0] = 0;
                continue;
            }
        }
        if (c < 0) continue;
        int gone = 0;
        while (!gone) {
            long r;
            if (mgot < sizeof m) {
                r = recv(c, (uint8_t *)&m + mgot, sizeof m - mgot, 0);
                if (r > 0) {
                    mgot += (unsigned)r;
                    if (mgot < sizeof m) continue;
                    left = m.len;
                    if ((m.type == SND_PCM && (m.len % FRAME_BYTES || m.len > 1 << 20)) || (m.type != SND_PCM && m.len != 4) || m.type < SND_PCM || m.type > SND_PAUSE) gone = 1;
                    if (!left) mgot = 0;
                    continue;
                }
            } else if (m.type != SND_PCM) {
                r = recv(c, part + (4 - left), left, 0);
                if (r > 0) {
                    left -= (unsigned)r;
                    if (left) continue;
                    uint32_t v;
                    memcpy(&v, part, 4);
                    if (m.type == SND_PAUSE) { held = v != 0; moved_at = now_s(); mgot = 0; continue; }
                    gen = v; head = fill = 0; written = silence = 0; mgot = 0;
                    if (pcm) { A.drop(pcm); A.prepare(pcm); moved_at = now_s(); }
                    continue;
                }
            } else {
                if (fill >= RING) break;
                unsigned at = (head + fill) % RING, room = (at >= head && fill < RING ? RING - at : head - at);
                if (room > RING - fill) room = RING - fill;
                unsigned want = room * FRAME_BYTES - odd;
                if (want > left) want = left;
                r = recv(c, (uint8_t *)(ring + at * 2) + odd, want, 0);
                if (r > 0) {
                    got_at = now_s();
                    left -= (unsigned)r;
                    fill += (odd + (unsigned)r) / FRAME_BYTES;
                    odd = (odd + (unsigned)r) % FRAME_BYTES;
                    if (!left) mgot = 0;
                    continue;
                }
            }
            if (r < 0 && (errno == EAGAIN || errno == EINTR)) break;
            gone = 1;
        }
        double t = now_s();
        pthread_mutex_lock(&O.m);
        if (O.next > 0 && !O.busy && !O.got && !pcm) wait_to = 0;        /* it did not open: no use in waiting */
        if (O.got) { if (gone || pcm) A.close(O.got); else { pcm = O.got; moved_at = t; silence = 0; } O.got = NULL; }
        else if (!gone && !pcm && !O.busy && t >= O.next) {
            pthread_t th;
            O.busy = 1;
            if (pthread_create(&th, NULL, opener, NULL)) O.busy = 0; else pthread_detach(th);
        }
        pthread_mutex_unlock(&O.m);
        if (gone) { close(c); c = -1; pcm_close(); fprintf(stderr, "p96-player-sound: the player went, the input is closed\n"); continue; }
        pump();
        if (t - acked >= 0.02) {
            struct sound_ack k = { SOUND_MAGIC, gen, pcm ? SND_RUNNING : SND_WAITING, !held && (pcm ? A.state(pcm) == 3 /* running */ : t >= wait_to), played() };
            acked = t;
            if (send(c, &k, sizeof k, MSG_NOSIGNAL) != sizeof k && errno != EAGAIN) { close(c); c = -1; pcm_close(); }
        }
    }
}
