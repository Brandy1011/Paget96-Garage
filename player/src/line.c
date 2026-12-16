// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
/* The app's lines: a flat JSON object of strings, numbers, true, false, null and lists of strings. */
#include "line.h"
#include <ctype.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *ws(const char *p) { while (isspace((unsigned char)*p)) p++; return p; }
static int hex4(const char *p) {
    int v = 0;
    for (int i = 0; i < 4; i++) { int c = (unsigned char)p[i]; if (!isxdigit(c)) return -1; v = v * 16 + (c <= '9' ? c - '0' : (c | 32) - 'a' + 10); }
    return v;
}
static char *utf8(char *w, int c) {
    if (c < 0x80) { *w++ = (char)c; return w; }
    if (c < 0x800) *w++ = (char)(0xc0 | c >> 6);
    else {
        if (c < 0x10000) *w++ = (char)(0xe0 | c >> 12);
        else { *w++ = (char)(0xf0 | c >> 18); *w++ = (char)(0x80 | (c >> 12 & 63)); }
        *w++ = (char)(0x80 | (c >> 6 & 63));
    }
    *w++ = (char)(0x80 | (c & 63));
    return w;
}
/** p at the opening quote; returns the place after the closing one and the text, or NULL. */
static const char *text(const char *p, char **out) {
    char *o = malloc(strlen(p) + 1), *w = o;
    if (!o) return NULL;
    for (p++; *p && *p != '"'; p++) {
        if (*p != '\\') { *w++ = *p; continue; }
        p++;
        if (!*p) break;
        if (*p == 'u') {
            int c = hex4(p + 1), d;
            if (c <= 0) break;
            p += 4;
            if (c >= 0xd800 && c < 0xdc00 && p[1] == '\\' && p[2] == 'u' && (d = hex4(p + 3)) >= 0xdc00 && d < 0xe000) { c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00); p += 6; }
            w = utf8(w, c);
        } else *w++ = *p == 'n' ? '\n' : *p == 't' ? '\t' : *p == 'r' ? '\r' : *p == 'b' || *p == 'f' ? ' ' : *p;
    }
    if (*p != '"') { free(o); return NULL; }
    *w = 0; *out = o;
    return p + 1;
}
void cmd_free(struct cmd *c) {
    free(c->url); free(c->audio); free(c->ua);
    for (int i = 0; i < c->ndns; i++) free(c->dns[i]);
    memset(c, 0, sizeof *c);
}
int cmd_read(const char *p, struct cmd *c) {
    char *k = NULL, *v = NULL;
    memset(c, 0, sizeof *c);
    p = ws(p);
    if (*p++ != '{') return 0;
    p = ws(p);
    while (*p == '"') {
        double n = 0;
        if (!(p = text(p, &k))) goto bad;
        p = ws(p);
        if (*p++ != ':') goto bad;
        p = ws(p);
        if (*p == '"') {
            if (!(p = text(p, &v))) goto bad;
            if (!strcmp(k, "cmd")) snprintf(c->cmd, sizeof c->cmd, "%s", v);
            else if (!strcmp(k, "url") && !c->url) { c->url = v; v = NULL; }
            else if (!strcmp(k, "audio") && !c->audio) { c->audio = v; v = NULL; }
            else if (!strcmp(k, "ua") && !c->ua) { c->ua = v; v = NULL; }
            free(v); v = NULL;
        } else if (*p == '[') {
            p = ws(p + 1);
            while (*p == '"') {
                if (!(p = text(p, &v))) goto bad;
                if (!strcmp(k, "dns") && c->ndns < 4) c->dns[c->ndns++] = v; else free(v);
                v = NULL; p = ws(p);
                if (*p == ',') p = ws(p + 1);
            }
            if (*p++ != ']') goto bad;
        } else {
            if (!strncmp(p, "true", 4)) { n = 1; p += 4; }
            else if (!strncmp(p, "false", 5)) p += 5;
            else if (!strncmp(p, "null", 4)) p += 4;
            else { char *e; n = strtod(p, &e); if (e == p || !isfinite(n)) goto bad; p = e; }
            if (!strcmp(k, "at")) c->at = n; else if (!strcmp(k, "on")) c->on = n != 0;
        }
        free(k); k = NULL;
        p = ws(p);
        if (*p == ',') p = ws(p + 1);
        else if (*p != '}') goto bad;
    }
    if (*p == '}' && c->cmd[0]) return 1;
bad:
    free(k); free(v); cmd_free(c);
    return 0;
}
