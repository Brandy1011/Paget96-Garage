// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
/*
 * p96-player: the native half of the Video app. The app starts one for each video (apps/p96_video/player.js has the
 * lines both say, one JSON object a line). It opens the address with FFmpeg, decodes, gives the picture to the renderer
 * through a frame file in /dev/shm (renderer/PROTOCOL.md, Video) and the sound to the sound service (sound.c).
 *
 * Threads: main reads the app's lines and watches; one reader per address (a video can come as two: picture and sound
 * apart); one decodes the sound, one the picture. The sound is the clock; without sound, time is.
 *
 * The picture is off until the app says on, and goes off the moment it says so: the frame file then holds a black
 * frame. With the picture off nothing is decoded; what came since the last whole picture is kept, so turning it on
 * shows the place the sound is at.
 *
 * Read ahead is kept in memory only (AHEAD_BYTES, AHEAD_S), never on the flash.
 */
#define _GNU_SOURCE
#include "p96.h"
#include "line.h"
#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/mman.h>
#include <sys/prctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/imgutils.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
#include <libswscale/swscale.h>

#define AHEAD_BYTES (48 << 20)
#define AHEAD_S 120.0
#define START_S 1.0             /* read before the first sound */
#define AGAIN_S 2.0             /* read before going on after it ran dry */
#define GAP_S 30.0              /* one of the two has this much waiting and the other nothing: the other has a hole, go on */
#define MAX_W 1920              /* the screen is 1920x720: nothing larger is made */
#define MAX_H 720
#define SINK_AHEAD (RATE / 4)   /* sound handed on before it is heard */
#define LATE_S 0.10
#define CMD_MAX 65536

double now_s(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }

/* ---------- what it says ---------- */
static pthread_mutex_t out_lock = PTHREAD_MUTEX_INITIALIZER;
__attribute__((format(printf, 1, 2))) static void say(const char *fmt, ...) {
    char b[1024]; va_list a;
    va_start(a, fmt); int n = vsnprintf(b, sizeof b - 1, fmt, a); va_end(a);
    if (n < 0) return;
    if (n > (int)sizeof b - 2) n = sizeof b - 2;
    b[n++] = '\n';
    pthread_mutex_lock(&out_lock);
    for (int i = 0; i < n;) { ssize_t w = write(1, b + i, (size_t)(n - i)); if (w <= 0) break; i += (int)w; }
    pthread_mutex_unlock(&out_lock);
}

/* ---------- the state, all under one lock ---------- */
struct pkt { struct pkt *next; AVPacket *p; double t; };
struct queue { struct pkt *first, *last; size_t bytes; double from, to; int n; };   /* from, to: the seconds it covers */
struct input {
    AVFormatContext *f; char *url; int video, audio;           /* stream numbers, -1: none here */
    double t0; int eof, err, seek, opened; pthread_t th;
};
static pthread_mutex_t L = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t C;
static struct input in[2];
static int nin;
static struct queue qv, qa;
static int serial;                       /* one more at each seek: what was read before it is thrown away */
static double seek_to, from_at;          /* where the last seek goes; nothing before from_at is shown or heard */
static volatile int quitting;
static int paused, picture, buffering = 1, started, live, dry, running;
static int v_done, a_done;               /* the serial each decoder is through with, +1 */
static AVCodecContext *vc, *ac;
static struct input *vin, *ain;

static void wait_ms(int ms) {
    struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
    t.tv_nsec += (long)ms * 1000000; t.tv_sec += t.tv_nsec / 1000000000; t.tv_nsec %= 1000000000;
    pthread_cond_timedwait(&C, &L, &t);
}
static void q_drop(struct queue *q) {
    struct pkt *p = q->first;
    q->first = p->next; if (!q->first) q->last = NULL;
    q->bytes -= (size_t)p->p->size + sizeof *p; q->n--;
    if (q->first) q->from = q->first->t;
    av_packet_free(&p->p); free(p);
}
static void q_clear(struct queue *q) { while (q->first) q_drop(q); q->from = q->to = 0; }
static double q_len(const struct queue *q) { return q->n && q->to > q->from ? q->to - q->from : 0; }
static void q_put(struct queue *q, AVPacket *p, double t) {
    struct pkt *k = calloc(1, sizeof *k);
    if (!k) { av_packet_free(&p); return; }
    k->p = p; k->t = t;
    if (q->last) q->last->next = k; else { q->first = k; q->from = q->to = t; }
    q->last = k; q->n++; q->bytes += (size_t)p->size + sizeof *k;
    if (t < q->from - 10) q->from = q->to = t;        /* the stream's clock started over */
    else if (t > q->to) q->to = t;
}
static int full(void) { return qv.bytes + qa.bytes > AHEAD_BYTES; }

/* ---------- the sound's way out, and the clock ---------- */
static struct {
    int fd, running, moving; uint32_t gen; uint64_t sent, heard; double heard_at;
    double end_t; int have;              /* the place in the video at the end of what was sent */
    double next_try;
    struct sound_ack k; unsigned kn;
} S = { .fd = -1 };
static const char *sound_sock = SOUND_SOCKET;
static struct { double t, at; int on, have; } T;       /* the clock without sound: at `at` it was t */

static int by_sound(void) { return ac && a_done != serial + 1; }
static uint64_t heard_now(void) {        /* what was heard by now: the last word of the service and the time since */
    double n = (double)S.heard + (paused || (S.fd >= 0 && !S.moving) ? 0 : (now_s() - S.heard_at) * RATE);
    return n > (double)S.sent ? S.sent : (uint64_t)n;
}
static void heard_set(uint64_t n) { S.heard = n > S.sent ? S.sent : n; S.heard_at = now_s(); }
/** The place in the video that is heard now; under 0: none yet. */
static double clock_now(void) {
    if (by_sound()) return S.have ? S.end_t - (double)(S.sent - heard_now()) / RATE : -1;
    return !T.have ? -1 : T.on ? T.t + now_s() - T.at : T.t;
}
static void time_run(int on) {
    if (by_sound() || !T.have || on == T.on) return;
    if (!on) T.t = clock_now();
    T.at = now_s(); T.on = on;
}
static void time_set(double t) { T.t = t; T.at = now_s(); T.have = 1; T.on = !paused && !buffering; }

static void sink_close(void) { if (S.fd >= 0) { close(S.fd); S.fd = -1; S.kn = 0; S.running = 0; say("{\"ev\":\"sound\",\"on\":false}"); } }
static int sink_send(uint32_t type, const void *b, uint32_t n) {     /* the service takes it at once unless it hangs: then it is left */
    struct sound_msg m = { type, n }; double end = now_s() + 1;
    for (int part = 0; part < 2; part++) {
        const uint8_t *p = part ? b : (const void *)&m; size_t left = part ? n : sizeof m;
        while (left && S.fd >= 0) {
            ssize_t w = send(S.fd, p, left, MSG_NOSIGNAL);
            if (w > 0) { p += w; left -= (size_t)w; continue; }
            if (w < 0 && (errno == EAGAIN || errno == EINTR) && now_s() < end) { struct pollfd f = { .fd = S.fd, .events = POLLOUT }; poll(&f, 1, 20); continue; }
            sink_close();
        }
    }
    return S.fd >= 0;
}
static void sink_flush(void) {
    S.gen++; S.sent = S.heard = 0; S.have = 0; S.moving = 0; S.heard_at = now_s();
    if (S.fd >= 0) sink_send(SND_FLUSH, &S.gen, 4);
}
static void sink_open(void) {
    struct sockaddr_un a = { .sun_family = AF_UNIX };
    if (S.fd >= 0 || now_s() < S.next_try) return;
    S.next_try = now_s() + 2;
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (fd < 0) return;
    snprintf(a.sun_path, sizeof a.sun_path, "%s", sound_sock);
    if (connect(fd, (struct sockaddr *)&a, sizeof a)) { close(fd); return; }
    fcntl(fd, F_SETFL, O_NONBLOCK);
    S.fd = fd; S.kn = 0;
    int had = S.have;                    /* the place stays; what was still on its way to nobody is taken as heard */
    sink_flush(); S.have = had;
}
static void sink_acks(void) {
    while (S.fd >= 0) {
        ssize_t r = recv(S.fd, (uint8_t *)&S.k + S.kn, sizeof S.k - S.kn, 0);
        if (r < 0 && (errno == EAGAIN || errno == EINTR)) return;
        if (r <= 0) { sink_close(); return; }
        S.kn += (unsigned)r;
        if (S.kn < sizeof S.k) continue;
        S.kn = 0;
        if (S.k.magic != SOUND_MAGIC) { sink_close(); return; }
        if (S.k.state == SND_TAKEN) { sink_close(); S.next_try = 1e18; return; }
        if (S.k.gen != S.gen) continue;
        if ((int)S.k.state != S.running) { S.running = (int)S.k.state; say("{\"ev\":\"sound\",\"on\":%s}", S.running ? "true" : "false"); }
        S.moving = (int)S.k.moving; heard_set(S.k.played);
    }
}

/* ---------- the picture's way out ---------- */
static struct { int fd, w, h, all; uint8_t *map; size_t size, frame; char path[96]; struct SwsContext *sws; int black; } V = { .fd = -1 };
static const char *video_name = "p96_video";
static uint32_t *vhead(void) { return (uint32_t *)(void *)V.map; }
static uint8_t *vslot(uint32_t s) { return V.map + 64 + V.frame * s; }
static void video_publish(uint32_t slot) {
    uint32_t *h = vhead();
    __atomic_store_n(&h[5], slot, __ATOMIC_RELEASE);
    __atomic_store_n(&h[4], h[4] + 1, __ATOMIC_RELEASE);
}
static uint32_t video_free(void) { return (vhead()[5] + 1) % vhead()[6]; }
static void video_black(void) {          /* by the picture's thread only: no one else writes a slot */
    if (!V.map || V.black) return;
    uint32_t s = video_free(); size_t y = (size_t)V.w * V.h;
    memset(vslot(s), V.all ? 0 : 16, y); memset(vslot(s) + y, 128, y / 2);
    video_publish(s); V.black = 1;
}
/** Files a player that was killed left behind (its number is no longer a program). */
static void video_sweep(void) {
    DIR *d = opendir("/dev/shm"); struct dirent *e; char pre[80], p[300];
    if (!d) return;
    int n = snprintf(pre, sizeof pre, "mgu-video-%s.", video_name);
    while ((e = readdir(d))) {
        if (strncmp(e->d_name, pre, (size_t)n)) continue;
        int pid = atoi(e->d_name + n);
        if (pid > 0 && kill(pid, 0) && errno == ESRCH) { snprintf(p, sizeof p, "/dev/shm/%s", e->d_name); unlink(p); }
    }
    closedir(d);
}
static int video_file(const AVFrame *f) {
    double sar = f->sample_aspect_ratio.num > 0 && f->sample_aspect_ratio.den > 0 ? av_q2d(f->sample_aspect_ratio) : 1, w, h = f->height, k = 1;
    if (!(sar > 0.2 && sar < 5)) sar = 1;
    w = f->width * sar;
    if (w > MAX_W) k = MAX_W / w;
    if (h * k > MAX_H) k = MAX_H / h;
    V.w = (int)(w * k + 0.5) & ~1; V.h = (int)(h * k + 0.5) & ~1;
    if (V.w < 16) V.w = 16;
    if (V.h < 16) V.h = 16;
    V.frame = (size_t)V.w * V.h * 3 / 2; V.size = 64 + V.frame * 3;
    snprintf(V.path, sizeof V.path, "/dev/shm/mgu-video-%s.%d", video_name, (int)getpid());
    unlink(V.path);
    V.fd = open(V.path, O_RDWR | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW, 0600);
    int e = V.fd < 0 ? errno : posix_fallocate(V.fd, 0, (off_t)V.size);
    void *m = e ? MAP_FAILED : mmap(NULL, V.size, PROT_READ | PROT_WRITE, MAP_SHARED, V.fd, 0);
    if (m == MAP_FAILED) { fprintf(stderr, "p96-player: no frame file: %s\n", strerror(e ? e : errno)); if (V.fd >= 0) close(V.fd); unlink(V.path); V.path[0] = 0; return 0; }
    V.map = m;
    V.all = f->color_range == AVCOL_RANGE_JPEG || f->format == AV_PIX_FMT_YUVJ420P || f->format == AV_PIX_FMT_YUVJ422P || f->format == AV_PIX_FMT_YUVJ444P;
    uint32_t *o = vhead();
    o[1] = 1; o[2] = (uint32_t)V.w; o[3] = (uint32_t)V.h; o[6] = 3;
    o[7] = f->colorspace == AVCOL_SPC_BT709 || (f->colorspace != AVCOL_SPC_BT470BG && f->colorspace != AVCOL_SPC_SMPTE170M && f->height >= 576);
    o[8] = (uint32_t)V.all;
    __atomic_store_n(&o[0], 0x4656474du, __ATOMIC_RELEASE);
    say("{\"ev\":\"video\",\"path\":\"%s\",\"w\":%d,\"h\":%d}", V.path, V.w, V.h);
    return 1;
}
/** A decoded frame into the slot no one reads. */
static int video_draw(const AVFrame *f) {
    if (!V.map && !video_file(f)) return 0;
    uint8_t *d[4] = { vslot(video_free()) }; int ls[4] = { V.w, V.w / 2, V.w / 2 };
    d[1] = d[0] + (size_t)V.w * V.h; d[2] = d[1] + (size_t)V.w * V.h / 4;
    if (f->width == V.w && f->height == V.h && (f->format == AV_PIX_FMT_YUV420P || f->format == AV_PIX_FMT_YUVJ420P)) {
        av_image_copy(d, ls, (const uint8_t **)f->data, f->linesize, AV_PIX_FMT_YUV420P, V.w, V.h);
        return 1;
    }
    /* the range stays as the file's head says it: full in, full out */
    int src = f->format, yuvj = src == AV_PIX_FMT_YUVJ420P || src == AV_PIX_FMT_YUVJ422P || src == AV_PIX_FMT_YUVJ444P;
    V.sws = sws_getCachedContext(V.sws, f->width, f->height, src, V.w, V.h, yuvj && V.all ? AV_PIX_FMT_YUVJ420P : AV_PIX_FMT_YUV420P, SWS_FAST_BILINEAR, NULL, NULL, NULL);
    if (!V.sws) return 0;
    sws_scale(V.sws, (const uint8_t *const *)f->data, f->linesize, 0, f->height, d, ls);
    return 1;
}

static void quit_now(int code) {         /* no waiting for a server that does not answer: the frame file goes, the rest is the kernel's */
    quitting = 1;
    if (V.path[0]) unlink(V.path);
    _exit(code);
}
static void on_signal(int s) { (void)s; if (V.path[0]) unlink(V.path); _exit(0); }

/* ---------- reading ---------- */
static void fail(int e, const char *what) {
    char m[100] = ""; int net = 0; const char *why;
    av_strerror(e, m, sizeof m);
    switch (e) {
    case AVERROR(ETIMEDOUT): case AVERROR(ECONNREFUSED): case AVERROR(ECONNRESET): case AVERROR(ENETUNREACH): case AVERROR(EHOSTUNREACH):
    case AVERROR(EPIPE): case AVERROR(EIO): case AVERROR(ENETDOWN): case AVERROR(EAGAIN):
        net = 1; why = "The address did not answer."; break;
    case AVERROR_HTTP_SERVER_ERROR: case AVERROR_HTTP_TOO_MANY_REQUESTS: net = 1; why = "The server is not ready to give the video."; break;
    case AVERROR_HTTP_NOT_FOUND: why = "Nothing is at this address any more (404)."; break;
    case AVERROR_HTTP_FORBIDDEN: case AVERROR_HTTP_UNAUTHORIZED: why = "The server does not give this video to the car."; break;
    case AVERROR(ENOENT): why = "The file is not there."; break;
    case AVERROR_INVALIDDATA: case AVERROR_DEMUXER_NOT_FOUND: case AVERROR_STREAM_NOT_FOUND: why = "There is no video the player knows at this address."; break;
    case AVERROR_DECODER_NOT_FOUND: why = "The player does not know this kind of video."; break;
    case AVERROR_PROTOCOL_NOT_FOUND: why = "The player does not open this kind of address."; break;
    default: why = "The video could not be played."; break;
    }
    fprintf(stderr, "p96-player: %s: %s\n", what, m);
    say("{\"ev\":\"error\",\"why\":\"%s\",\"net\":%s}", why, net ? "true" : "false");
}
static int interrupted(void *x) { (void)x; return quitting; }
static char *file_path(const char *u) {          /* file:///media/a%20b.mp4 -> file:/media/a b.mp4 */
    const char *p = u + 7; char *o = malloc(strlen(u) + 8), *w;
    if (!o || *p != '/') { free(o); return NULL; }
    strcpy(o, "file:"); w = o + 5;
    for (; *p; p++) {
        if (*p == '%' && isxdigit((unsigned char)p[1]) && isxdigit((unsigned char)p[2])) {
            char h[3] = { p[1], p[2], 0 }; int c = (int)strtol(h, NULL, 16);
            if (!c) { free(o); return NULL; }
            *w++ = (char)c; p += 2;
        } else *w++ = *p;
    }
    *w = 0;
    return o;
}
static char *agent;
static int is_net(const char *u) { return !strncasecmp(u, "http://", 7) || !strncasecmp(u, "https://", 8); }
static int input_open(struct input *i) {
    AVDictionary *o = NULL; char *path = NULL; int e, net = is_net(i->url);
    if (!net && (strncasecmp(i->url, "file://", 7) || !(path = file_path(i->url)))) return AVERROR_PROTOCOL_NOT_FOUND;
    i->f = avformat_alloc_context();
    if (!i->f) { free(path); return AVERROR(ENOMEM); }
    i->f->interrupt_callback = (AVIOInterruptCB){ interrupted, i };
    /* a list from the internet may never name a file in the car */
    av_dict_set(&o, "protocol_whitelist", net ? "http,https,tls,tcp,crypto,data" : "file", 0);
    if (net) {
        av_dict_set(&o, "rw_timeout", "15000000", 0);
        av_dict_set(&o, "reconnect", "1", 0); av_dict_set(&o, "reconnect_delay_max", "4", 0);
        if (agent) av_dict_set(&o, "user_agent", agent, 0);
    }
    i->f->max_analyze_duration = 4 * AV_TIME_BASE;
    e = avformat_open_input(&i->f, net ? i->url : path, NULL, &o);
    av_dict_free(&o); free(path);
    if (e < 0) return e;
    e = avformat_find_stream_info(i->f, NULL);
    return e < 0 ? e : 0;
}
static void *opener(void *x) {
    struct input *i = x; int e = input_open(i);
    pthread_mutex_lock(&L); i->err = e; i->opened = 1; pthread_mutex_unlock(&L);
    return NULL;
}
/** The picture's stream: the tallest up to the screen's height, else the smallest there is; never a cover. */
static int pick_video(AVFormatContext *f) {
    int best = -1, bh = 0;
    for (unsigned k = 0; k < f->nb_streams; k++) {
        AVStream *s = f->streams[k]; int h = s->codecpar->height;
        if (s->codecpar->codec_type != AVMEDIA_TYPE_VIDEO || (s->disposition & AV_DISPOSITION_ATTACHED_PIC) || !avcodec_find_decoder(s->codecpar->codec_id)) continue;
        if (best < 0 || (bh > MAX_H ? h < bh : h <= MAX_H && h > bh)) { best = (int)k; bh = h; }
    }
    return best;
}
static AVCodecContext *decoder(AVStream *s, int video) {
    const AVCodec *c = avcodec_find_decoder(s->codecpar->codec_id);
    AVCodecContext *x = c ? avcodec_alloc_context3(c) : NULL;
    if (!x) return NULL;
    avcodec_parameters_to_context(x, s->codecpar);
    x->pkt_timebase = s->time_base;
    if (video) { x->thread_count = 3; x->thread_type = FF_THREAD_FRAME | FF_THREAD_SLICE; }
    if (avcodec_open2(x, c, NULL) < 0) avcodec_free_context(&x);
    return x;
}
static double ahead(void) {              /* seconds read and waiting, of the one that has less */
    double v = vin ? q_len(&qv) : 1e9, a = ac ? q_len(&qa) : 1e9;
    return v < a ? v : a;
}
static void *reader(void *x) {
    struct input *i = x; AVPacket *p = av_packet_alloc(); int mine = 0;
    pthread_mutex_lock(&L);
    while (!quitting) {
        if (i->seek) {
            double to = seek_to; mine = serial; i->seek = 0;
            pthread_mutex_unlock(&L);
            int64_t ts = (int64_t)((to + i->t0) * AV_TIME_BASE);
            if (avformat_seek_file(i->f, -1, INT64_MIN, ts, ts, 0) < 0) fprintf(stderr, "p96-player: the place could not be reached\n");
            pthread_mutex_lock(&L);
            continue;
        }
        double got = i->audio >= 0 && i->video >= 0 ? ahead() : q_len(i->audio >= 0 ? &qa : &qv);
        if (i->eof || i->err || full() || got > AHEAD_S) { wait_ms(100); continue; }
        pthread_mutex_unlock(&L);
        int e = av_read_frame(i->f, p);
        pthread_mutex_lock(&L);
        if (e < 0) {
            if (mine == serial && !i->seek) { if (e == AVERROR_EOF && is_net(i->url) && i->f->pb && i->f->pb->error < 0 && i->f->pb->error != AVERROR_EOF) e = i->f->pb->error; if (e == AVERROR_EOF) i->eof = 1; else if (e == AVERROR(EAGAIN)) wait_ms(20); else i->err = e; }
        } else if (mine == serial && (p->stream_index == i->video || p->stream_index == i->audio)) {
            AVStream *s = i->f->streams[p->stream_index]; struct queue *to = p->stream_index == i->video ? &qv : &qa;
            int64_t ts = p->dts != AV_NOPTS_VALUE ? p->dts : p->pts;
            AVPacket *k = av_packet_alloc();
            if (k) { av_packet_move_ref(k, p); q_put(to, k, ts == AV_NOPTS_VALUE ? to->to : ts * av_q2d(s->time_base) - i->t0); }
        }
        pthread_cond_broadcast(&C);
        av_packet_unref(p);
    }
    pthread_mutex_unlock(&L);
    av_packet_free(&p);
    return NULL;
}
static int over(const struct input *i) { return i->eof || i->err; }
static int all_read(void) { for (int i = 0; i < nin; i++) if (!over(&in[i])) return 0; return 1; }
static int enough(double want) {
    if (all_read() || full() || q_len(&qv) > GAP_S || q_len(&qa) > GAP_S) return 1;
    return ahead() >= want && (!vin || qv.n) && (!ac || qa.n);
}
/** Nothing is left to play: both wait until enough is read, or there is no more. */
static void hold(void) {
    if (buffering || enough(0.2)) return;
    time_run(0);
    buffering = 1; dry = started;
    if (started) say("{\"ev\":\"stall\"}");
}
static void hold_check(void) {
    if (!buffering || !enough(dry && !live ? AGAIN_S : START_S)) return;
    buffering = 0;
    if (!paused) time_run(1);
    pthread_cond_broadcast(&C);
}
static void began(void) {
    double d = (double)(vin ? vin : ain)->f->duration;
    if (started) return;
    started = 1;
    say("{\"ev\":\"playing\",\"dur\":%.2f,\"live\":%s}", live || d <= 0 ? 0.0 : d / AV_TIME_BASE, live ? "true" : "false");
    if (ac && S.fd < 0) say("{\"ev\":\"sound\",\"on\":false}");
}

/* ---------- the sound ---------- */
/** Hands n frames on, the first of them at t; with the lock held. 0: a seek or the end came in between. */
static int sound_out(const int16_t *b, int n, double t, int mine) {
    if (t < from_at) { int cut = from_at - t > 10 ? n : (int)((from_at - t) * RATE); if (cut >= n) return 1; b += cut * 2; n -= cut; t = from_at; }
    while (n > 0) {
        if (quitting || mine != serial) return 0;
        if (buffering || paused || S.sent - heard_now() >= SINK_AHEAD) { wait_ms(10); continue; }
        int k = n > 1024 ? 1024 : n;
        sink_open();
        if (S.fd >= 0) sink_send(SND_PCM, b, (uint32_t)(k * FRAME_BYTES));
        heard_set(heard_now());
        S.sent += (uint64_t)k; n -= k; b += k * 2; t += (double)k / RATE;
        S.end_t = t; S.have = 1;
        began();
        pthread_cond_broadcast(&C);
    }
    return 1;
}
static void *sounder(void *x) {
    static int16_t pcm[RATE * 2], quiet[2048];
    AVFrame *f = av_frame_alloc(); SwrContext *sw = NULL; int rate = 0, fmt = -1, mine = 0, drained = 0; AVChannelLayout lay = { 0 };
    const AVStream *s = ain->f->streams[ain->audio]; double next = from_at; (void)x;
    pthread_mutex_lock(&L);
    while (!quitting) {
        if (mine != serial) { mine = serial; drained = 0; next = from_at; avcodec_flush_buffers(ac); swr_free(&sw); rate = 0; }
        if (drained) {
            if (a_done != mine + 1 && S.sent == heard_now()) { double e = S.have ? S.end_t : from_at; a_done = mine + 1; time_set(e); pthread_cond_broadcast(&C); }
            wait_ms(20); continue;
        }
        if (!qa.n && !over(ain)) {
            if (!paused && !buffering && S.sent - heard_now() < RATE / 20) {
                if (started && (full() || q_len(&qv) > GAP_S)) { sound_out(quiet, 1024, next, mine); next += 1024.0 / RATE; continue; }   /* a hole in the sound */
                hold();
            }
            wait_ms(20); continue;
        }
        if (buffering) { wait_ms(20); continue; }
        AVPacket *p = NULL;
        if (qa.n) { p = av_packet_clone(qa.first->p); q_drop(&qa); pthread_cond_broadcast(&C); }
        pthread_mutex_unlock(&L);
        int last = !p, bad = 0;
        avcodec_send_packet(ac, p);              /* what is broken is left out: the next one tells */
        av_packet_free(&p);
        for (;;) {
            int r = avcodec_receive_frame(ac, f);
            if (r == AVERROR(EAGAIN) || r == AVERROR_EOF || (r < 0 && ++bad > 50)) { if (last) drained = 1; break; }
            if (r < 0) continue;
            if (!f->ch_layout.nb_channels || f->sample_rate <= 0) continue;
            if (!sw || rate != f->sample_rate || fmt != f->format || av_channel_layout_compare(&lay, &f->ch_layout)) {
                AVChannelLayout two = AV_CHANNEL_LAYOUT_STEREO;
                swr_free(&sw); rate = f->sample_rate; fmt = f->format;
                av_channel_layout_uninit(&lay); av_channel_layout_copy(&lay, &f->ch_layout);
                if (swr_alloc_set_opts2(&sw, &two, AV_SAMPLE_FMT_S16, RATE, &lay, fmt, rate, 0, NULL) < 0 || swr_init(sw) < 0) { swr_free(&sw); continue; }
            }
            uint8_t *o[1] = { (uint8_t *)pcm };
            int n = swr_convert(sw, o, RATE, (const uint8_t **)f->extended_data, f->nb_samples);
            if (n <= 0) continue;
            double t = f->best_effort_timestamp != AV_NOPTS_VALUE ? f->best_effort_timestamp * av_q2d(s->time_base) - ain->t0 : next;
            next = t + (double)n / RATE;
            pthread_mutex_lock(&L);
            int ok = sound_out(pcm, n, t, mine);
            pthread_mutex_unlock(&L);
            if (!ok) break;
        }
        pthread_mutex_lock(&L);
    }
    pthread_mutex_unlock(&L);
    return NULL;
}

/* ---------- the picture ---------- */
/** The picture is off: nothing is decoded; groups of pictures the sound has passed go, the one it is in stays. */
static void unseen(int mine) {
    double c = clock_now();
    video_black();
    for (int more = 1; more && c >= 0;) {
        struct pkt *k = qv.first ? qv.first->next : NULL;
        for (more = 0; k && k->t <= c; k = k->next) if (k->p->flags & AV_PKT_FLAG_KEY) { while (qv.first != k) q_drop(&qv); more = 1; break; }
    }
    if (!ac && !buffering && !T.have) { time_set(from_at > 0 ? from_at : 0); began(); }
    if (!ac && !qv.n && !over(vin) && !paused) hold();
    if (over(vin) && (qv.n ? c >= qv.to : 1) ) { q_clear(&qv); v_done = mine + 1; pthread_cond_broadcast(&C); }
    else if (over(vin) && ac && a_done == mine + 1) { q_clear(&qv); v_done = mine + 1; pthread_cond_broadcast(&C); }
}
static void *shower(void *x) {
    AVFrame *f = av_frame_alloc(); int mine = -1, drained = 0, fresh = 1, need = 1; (void)x;
    const AVStream *s = vin->f->streams[vin->video];
    double tb = av_q2d(s->time_base), every = s->avg_frame_rate.num > 0 && s->avg_frame_rate.den > 0 && av_q2d(s->avg_frame_rate) > 1 ? 1 / av_q2d(s->avg_frame_rate) : 0.04;
    double next = from_at, first_t = 0;
    pthread_mutex_lock(&L);
    while (!quitting) {
        if (mine != serial) { mine = serial; drained = 0; fresh = need = 1; next = from_at; avcodec_flush_buffers(vc); }
        if (!picture) {
            if (fresh != 1) { avcodec_flush_buffers(vc); fresh = 1; }
            need = 1; drained = 0;
            unseen(mine);
            wait_ms(50); continue;
        }
        if (drained) { if (v_done != mine + 1) { v_done = mine + 1; pthread_cond_broadcast(&C); } wait_ms(50); continue; }
        if (!qv.n && !over(vin)) {
            if (!paused && !buffering && clock_now() > next + 0.25) hold();
            wait_ms(20); continue;
        }
        if (buffering) { wait_ms(10); continue; }
        AVPacket *p = NULL;
        if (qv.n) {
            /* a decoder starts at a whole picture; a stream that marks none is taken after 12 s as it is */
            if (fresh == 1) { first_t = qv.first->t; fresh = 2; }
            if (fresh == 2 && !(qv.first->p->flags & AV_PKT_FLAG_KEY) && qv.first->t - first_t < 12) { q_drop(&qv); continue; }
            fresh = 0;
            /* far behind: the pictures no other picture needs are left out until it has caught up */
            double c = clock_now();
            vc->skip_frame = c >= 0 && qv.first->t < c - 0.5 ? AVDISCARD_NONREF : AVDISCARD_DEFAULT;
            p = av_packet_clone(qv.first->p);
            q_drop(&qv); pthread_cond_broadcast(&C);
        }
        pthread_mutex_unlock(&L);
        int last = !p, bad = 0;
        avcodec_send_packet(vc, p);              /* what is broken is left out: the next one tells */
        av_packet_free(&p);
        for (;;) {
            int r = avcodec_receive_frame(vc, f);
            if (r == AVERROR(EAGAIN) || r == AVERROR_EOF || (r < 0 && ++bad > 50)) { if (last) drained = 1; break; }
            if (r < 0) continue;
            double t = f->best_effort_timestamp != AV_NOPTS_VALUE ? f->best_effort_timestamp * tb - vin->t0 : next;
            next = t + every;
            pthread_mutex_lock(&L);
            if (!ac && !T.have && t >= from_at - every) time_set(t);
            double c = clock_now();
            int show = t >= from_at - every && (c < 0 || t >= c - LATE_S), ok = !quitting && mine == serial && picture;
            pthread_mutex_unlock(&L);
            if (!ok) break;
            if (!show || !video_draw(f)) continue;
            uint32_t slot = video_free();
            pthread_mutex_lock(&L);
            for (;;) {       /* until its time; the first one at once, also while paused; a time far off is a jump in the stream */
                ok = !quitting && mine == serial && picture;
                c = clock_now();
                if (!ok || need || (c >= 0 && (t <= c + 0.002 || t > c + 10))) break;
                wait_ms(c < 0 || t - c > 0.02 ? 20 : (int)((t - c) * 1000) + 1);
            }
            if (ok) { video_publish(slot); V.black = 0; need = 0; if (!ac) began(); }
            pthread_mutex_unlock(&L);
            if (!ok) break;
        }
        pthread_mutex_lock(&L);
    }
    pthread_mutex_unlock(&L);
    return NULL;
}

/* ---------- the app's orders ---------- */
static void do_seek(double to) {
    if (live) return;
    serial++; seek_to = from_at = to < 0 ? 0 : to;
    q_clear(&qv); q_clear(&qa); sink_flush();
    for (int i = 0; i < nin; i++) { in[i].seek = 1; in[i].eof = in[i].err = 0; }
    memset(&T, 0, sizeof T); buffering = 1; dry = 0;
    pthread_cond_broadcast(&C);
}
static void do_open(struct cmd *c) {
    if (nin || !c->url) return;          /* one video a program */
    dns_servers(c->dns, c->ndns);
    agent = c->ua; c->ua = NULL;
    in[0].url = c->url; c->url = NULL; nin = 1;
    if (c->audio) { in[1].url = c->audio; c->audio = NULL; nin = 2; }
    if (from_at <= 0) from_at = c->at > 0 ? c->at : 0;
    for (int i = 0; i < nin; i++) { in[i].video = in[i].audio = -1; if (pthread_create(&in[i].th, NULL, opener, &in[i])) quit_now(1); }
}
/** The addresses are open: what plays, the decoders, the threads. */
static void begin(void) {
    for (int i = 0; i < nin; i++) { pthread_join(in[i].th, NULL); if (in[i].err) { fail(in[i].err, i ? "open the sound" : "open"); quit_now(2); } }
    AVFormatContext *f0 = in[0].f, *f1 = in[nin - 1].f;
    int v = pick_video(f0), a = av_find_best_stream(f1, AVMEDIA_TYPE_AUDIO, -1, nin == 1 ? v : -1, NULL, 0);
    if (v >= 0 && (vc = decoder(f0->streams[v], 1))) { vin = &in[0]; in[0].video = v; }
    if (a >= 0 && (ac = decoder(f1->streams[a], 0))) { ain = &in[nin - 1]; in[nin - 1].audio = a; }
    if (!vin && !ain) { fail(f0->nb_streams ? AVERROR_DECODER_NOT_FOUND : AVERROR_STREAM_NOT_FOUND, "nothing to play"); quit_now(2); }
    live = f0->duration <= 0 && is_net(in[0].url);
    for (int i = 0; i < nin; i++) {
        AVFormatContext *f = in[i].f;
        for (unsigned k = 0; k < f->nb_streams; k++) if ((int)k != in[i].video && (int)k != in[i].audio) f->streams[k]->discard = AVDISCARD_ALL;
        in[i].t0 = f->start_time != AV_NOPTS_VALUE ? (double)f->start_time / AV_TIME_BASE : 0;
        if (in[i].video < 0 && in[i].audio < 0) in[i].eof = 1;
    }
    S.heard_at = now_s();
    if (live) from_at = -1e9; else if (from_at > 0) do_seek(from_at);
    pthread_t th;
    for (int i = 0; i < nin; i++) if (!in[i].eof && pthread_create(&in[i].th, NULL, reader, &in[i])) quit_now(1);
    if ((ac && pthread_create(&th, NULL, sounder, NULL)) || (vc && pthread_create(&th, NULL, shower, NULL))) quit_now(1);
    running = 1;
}
static void order(const char *line) {
    struct cmd c;
    if (!cmd_read(line, &c)) return;
    if (!strcmp(c.cmd, "stop")) quit_now(0);
    else if (!strcmp(c.cmd, "picture")) picture = c.on;
    else if (!strcmp(c.cmd, "pause") && !paused) {
        uint32_t on = 1;
        heard_set(heard_now()); time_run(0); paused = 1;
        if (S.fd >= 0) sink_send(SND_PAUSE, &on, 4);
        say("{\"ev\":\"paused\"}");
    } else if (!strcmp(c.cmd, "resume") && paused) {
        uint32_t on = 0;
        paused = 0; S.heard_at = now_s();
        if (!buffering) time_run(1);
        if (S.fd >= 0) sink_send(SND_PAUSE, &on, 4);
    } else if (!strcmp(c.cmd, "seek")) { if (running) do_seek(c.at); else from_at = c.at > 0 ? c.at : 0; }
    else if (!strcmp(c.cmd, "open")) do_open(&c);
    pthread_cond_broadcast(&C);
    cmd_free(&c);
}

int main(int argc, char **argv) {
    struct rlimit core = { 1, 1 };           /* 1: a crash never reaches the head unit's crash handler (F220) */
    setrlimit(RLIMIT_CORE, &core);
    if (argc > 1 && !strcmp(argv[1], "--version")) { printf("p96-player " P96_VERSION ", FFmpeg %s, %s\n", av_version_info(), avformat_license()); return 0; }
    if (argc > 1 && !strcmp(argv[1], "--sound-service")) return sound_service(argc, argv);
    for (int i = 1; i + 1 < argc; i += 2) {
        if (!strcmp(argv[i], "--sound")) sound_sock = argv[i + 1];
        else if (!strcmp(argv[i], "--name") && strlen(argv[i + 1]) < 40 && strspn(argv[i + 1], "abcdefghijklmnopqrstuvwxyz0123456789_") == strlen(argv[i + 1])) video_name = argv[i + 1];
    }
    prctl(PR_SET_PDEATHSIG, SIGTERM);        /* never without the app that allows the picture */
    signal(SIGPIPE, SIG_IGN); signal(SIGTERM, on_signal); signal(SIGINT, on_signal); signal(SIGHUP, on_signal);
    pthread_condattr_t ca; pthread_condattr_init(&ca); pthread_condattr_setclock(&ca, CLOCK_MONOTONIC); pthread_cond_init(&C, &ca);
    av_log_set_level(getenv("P96_PLAYER_DEBUG") ? AV_LOG_VERBOSE : AV_LOG_ERROR);
    dns_servers(NULL, 0);
    video_sweep();

    static char buf[CMD_MAX]; size_t n = 0; double pos_at = 0;
    for (;;) {
        struct pollfd pf[2] = { { .fd = 0, .events = POLLIN }, { .fd = S.fd, .events = POLLIN } };
        poll(pf, 2, 50);
        pthread_mutex_lock(&L);
        if (pf[0].revents) {
            ssize_t r = read(0, buf + n, sizeof buf - 1 - n);
            if (r <= 0) quit_now(0);         /* the app went */
            n += (size_t)r; buf[n] = 0;
            char *s = buf, *e;
            while ((e = memchr(s, '\n', n - (size_t)(s - buf)))) { *e = 0; order(s); s = e + 1; }
            n -= (size_t)(s - buf); memmove(buf, s, n);
            if (n >= sizeof buf - 1) n = 0;
        }
        if (!running) {
            int all = nin > 0;
            for (int i = 0; i < nin; i++) if (!in[i].opened) all = 0;
            pthread_mutex_unlock(&L);
            if (all) { begin(); }
            continue;
        }
        sink_acks();
        hold_check();
        double t = now_s(), c = clock_now();
        if (started && !paused && !buffering && c >= 0 && t - pos_at >= 1) { pos_at = t; say("{\"ev\":\"pos\",\"at\":%.2f}", c); }
        int err = 0, done = all_read() && (!vc || v_done == serial + 1) && (!ac || a_done == serial + 1) && !paused;
        for (int i = 0; i < nin; i++) if (in[i].err) err = in[i].err;
        pthread_mutex_unlock(&L);
        if (done) {
            if (err) { fail(err, "read"); quit_now(2); }
            say("{\"ev\":\"end\"}");
            quit_now(0);
        }
    }
}
