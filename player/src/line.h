// SPDX-License-Identifier: GPL-3.0-only
// Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
#ifndef P96_LINE_H
#define P96_LINE_H
/** One line from the app: a flat JSON object. */
struct cmd { char cmd[16]; char *url, *audio, *ua; double at; int on; char *dns[4]; int ndns; };
/** 1: read (cmd_free when done); 0: not a line the player knows, nothing to free. */
int cmd_read(const char *line, struct cmd *c);
void cmd_free(struct cmd *c);
#endif
