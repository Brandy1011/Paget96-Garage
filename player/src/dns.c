// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
/*
 * Names for the player. The head unit's own resolver answers only for BMW's network, so a name is asked of the DNS
 * servers the Store's uplink got from the phone (the app passes them with the address), then of public ones, as
 * lib/uplink.js does. FFmpeg calls getaddrinfo: the one here is linked before the C library's, finds the address and
 * hands the number on to the library's own.
 */
#define _GNU_SOURCE
#include "p96.h"
#include <arpa/inet.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <netdb.h>
#include <poll.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <unistd.h>

#define MAX_SERVERS 6
#define STEP_S 1.5
#define KEEP 32
#define KEEP_S 60
static struct sockaddr_storage servers[MAX_SERVERS];
static socklen_t server_len[MAX_SERVERS];
static int nservers, nown;
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;
static struct { char name[256]; char ip[16]; double at; } kept[KEEP];

typedef int (*gai_fn)(const char *, const char *, const struct addrinfo *, struct addrinfo **);
static gai_fn real_gai(void) {
    static gai_fn f;
    if (!f) f = (gai_fn)dlsym(RTLD_NEXT, "getaddrinfo");
    return f;
}

static void add_server(const char *s) {
    char host[64]; const char *port = "53"; size_t n;
    if (nservers >= MAX_SERVERS || !s) return;
    if (*s == '[') {
        const char *e = strchr(s, ']');
        if (!e) return;
        n = (size_t)(e - s - 1); s++;
        if (e[1] == ':') port = e + 2;
    } else {
        const char *c = strchr(s, ':');
        if (c && strchr(c + 1, ':')) c = NULL;       /* a bare IPv6 address */
        n = c ? (size_t)(c - s) : strlen(s);
        if (c) port = c + 1;
    }
    if (!n || n >= sizeof host) return;
    memcpy(host, s, n); host[n] = 0;
    struct addrinfo hint = { .ai_socktype = SOCK_DGRAM, .ai_flags = AI_NUMERICHOST | AI_NUMERICSERV }, *r = NULL;
    if (!real_gai() || real_gai()(host, port, &hint, &r) || !r) return;
    memcpy(&servers[nservers], r->ai_addr, r->ai_addrlen);
    server_len[nservers++] = r->ai_addrlen;
    freeaddrinfo(r);
}
void dns_servers(char **list, int n) {
    pthread_mutex_lock(&lock);
    nservers = 0;
    for (int i = 0; i < n && i < MAX_SERVERS - 2; i++) add_server(list[i]);
    nown = nservers;
    add_server("1.1.1.1"); add_server("8.8.8.8");
    pthread_mutex_unlock(&lock);
}

static int skip_name(const uint8_t *b, int n, int i) {
    while (i < n) {
        if (!b[i]) return i + 1;
        if ((b[i] & 0xc0) == 0xc0) return i + 2 <= n ? i + 2 : -1;
        i += b[i] + 1;
    }
    return -1;
}
/** The first A record of an answer to our question: 1 found, 0 no such name, -1 the server does not say, -2 not an answer to it. */
static int read_answer(const uint8_t *b, int n, uint16_t id, const uint8_t *q, int qn, char *ip) {
    if (n < 12 || (b[0] << 8 | b[1]) != id || !(b[2] & 0x80) || (b[4] << 8 | b[5]) != 1 || n < 12 + qn) return -2;
    for (int k = 0; k < qn; k++) if ((b[12 + k] | 0x20) != (q[k] | 0x20)) return -2;
    int rcode = b[3] & 15, an = b[6] << 8 | b[7], i = 12 + qn;
    if (rcode == 3) return 0;
    if (rcode) return -1;
    while (an-- > 0) {
        i = skip_name(b, n, i);
        if (i < 0 || i + 10 > n) return -1;
        int type = b[i] << 8 | b[i + 1], len = b[i + 8] << 8 | b[i + 9];
        i += 10;
        if (i + len > n) return -1;
        if (type == 1 && len == 4) { inet_ntop(AF_INET, b + i, ip, 16); return 1; }
        i += len;
    }
    return 0;
}
/** One server after the other, the next also after STEP_S of silence while the earlier ones may still answer. */
static int ask(const char *name, char *ip) {
    uint8_t q[300], m[320], b[1500];
    int qn = 0, fds[MAX_SERVERS], n = 0, got = -1;
    for (const char *p = name; *p;) {
        const char *e = strchr(p, '.');
        size_t l = e ? (size_t)(e - p) : strlen(p);
        if (!l || l > 63 || qn + l + 6 > sizeof q) return -1;
        q[qn++] = (uint8_t)l; memcpy(q + qn, p, l); qn += (int)l;
        p = e ? e + 1 : p + l;
    }
    q[qn++] = 0; q[qn++] = 0; q[qn++] = 1; q[qn++] = 0; q[qn++] = 1;
    uint16_t id = (uint16_t)(now_s() * 1e6);
    int r = open("/dev/urandom", O_RDONLY | O_CLOEXEC);
    if (r >= 0) { if (read(r, &id, 2) != 2) id ^= (uint16_t)getpid(); close(r); }
    uint8_t h[12] = { (uint8_t)(id >> 8), (uint8_t)id, 1, 0, 0, 1 };
    memcpy(m, h, 12); memcpy(m + 12, q, (size_t)qn);
    struct sockaddr_storage sv[MAX_SERVERS]; socklen_t sl[MAX_SERVERS]; int ns;
    pthread_mutex_lock(&lock);
    ns = nservers; memcpy(sv, servers, sizeof sv); memcpy(sl, server_len, sizeof sl);
    pthread_mutex_unlock(&lock);
    for (int s = 0; got < 0 && (s < ns || n); s++) {
        if (s < ns) {
            int fd = socket(sv[s].ss_family, SOCK_DGRAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
            if (fd < 0) continue;
            if (connect(fd, (struct sockaddr *)&sv[s], sl[s]) || send(fd, m, (size_t)(12 + qn), 0) < 0) { close(fd); continue; }
            fds[n++] = fd;
        }
        double end = now_s() + STEP_S;
        while (got < 0 && n) {
            struct pollfd pf[MAX_SERVERS];
            int left = (int)((end - now_s()) * 1000), refused = 0;
            if (left <= 0) break;
            for (int k = 0; k < n; k++) pf[k] = (struct pollfd){ .fd = fds[k], .events = POLLIN };
            if (poll(pf, (nfds_t)n, left) <= 0) break;
            for (int k = n - 1; k >= 0 && got < 0; k--) {
                if (!pf[k].revents) continue;
                int len = (int)recv(fds[k], b, sizeof b, 0);
                got = len > 0 ? read_answer(b, len, id, q, qn, ip) : -1;
                if (got == -1) { close(fds[k]); fds[k] = fds[--n]; refused = 1; }
            }
            if (refused) break;      /* a refusal moves on at once */
        }
        if (s >= ns) break;
    }
    while (n) close(fds[--n]);
    return got < 0 ? -1 : got;
}

int getaddrinfo(const char *host, const char *port, const struct addrinfo *hint, struct addrinfo **res) {
    gai_fn f = real_gai();
    unsigned char num[16];
    char ip[16] = "", h4[64];
    if (!f) return EAI_SYSTEM;
    if (host && *host == '[') return f(host, port, hint, res);
    if (!host || (hint && (hint->ai_flags & AI_NUMERICHOST)) || inet_pton(AF_INET, host, num) == 1 || inet_pton(AF_INET6, host, num) == 1
        || !strcmp(host, "localhost") || strlen(host) > 253) return f(host, port, hint, res);
    if (!nown) { int e = f(host, port, hint, res); if (!e) return 0; }
    pthread_mutex_lock(&lock);
    for (int i = 0; i < KEEP; i++) if (!strcmp(kept[i].name, host) && now_s() - kept[i].at < KEEP_S) memcpy(ip, kept[i].ip, sizeof ip);
    pthread_mutex_unlock(&lock);
    if (!ip[0]) {
        int got = ask(host, ip);
        if (got <= 0) return got == 0 ? EAI_NONAME : EAI_AGAIN;
        pthread_mutex_lock(&lock);
        int old = 0;
        for (int i = 1; i < KEEP; i++) if (kept[i].at < kept[old].at) old = i;
        snprintf(kept[old].name, sizeof kept[old].name, "%s", host);
        memcpy(kept[old].ip, ip, sizeof ip); kept[old].at = now_s();
        pthread_mutex_unlock(&lock);
    }
    snprintf(h4, sizeof h4, "%s", ip);
    return f(h4, port, hint, res);
}
