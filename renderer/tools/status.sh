#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-renderd. See NOTICE.
#
# What the renderers on this head unit are doing, read only: run it in an SSH shell on the unit and paste the
# output into a report.
#
#     sh status.sh
#
# It lists the renderer services and their processes, the renderer sockets and which process holds each one
# (the controller's @mgu-renderd-ccu too, so "who took the knob" has an answer), the graphics driver, the GL line
# p96-renderd logged at its start and its newest stats and controller lines. It starts, stops, writes and creates
# nothing: no systemctl start or restart, no touch of /run/mgu-render/stats-log (that file makes the renderer log
# stats; the script only says whether it is there).
#
# A connection says nothing about speed: "60 fps" is only what the stats lines measured. A software GL (llvmpipe,
# softpipe, swrast) in the GL line means the renderer draws on the CPU, whatever the connection says.

LOG=/run/p96-renderd/renderd.log
STATS=/run/mgu-render/stats-log

say() { printf '%s\n' "$*"; }
head1() { say ""; say "== $1"; }

# the processes (pid and name) that hold the socket with this inode
holders() {
	out=
	for d in /proc/[0-9]*; do
		for f in "$d"/fd/*; do
			l=$(readlink "$f" 2>/dev/null) || continue
			[ "$l" = "socket:[$1]" ] || continue
			out="$out ${d#/proc/}:$(cat "$d/comm" 2>/dev/null)"
			break
		done
	done
	say "${out:- nobody we can see}"
}

# the listening socket at this path (or @name for an abstract one): its inode in /proc/net/unix
inode_of() {
	awk -v p="$1" '$NF == p && $6 == "01" { print $7; exit }' /proc/net/unix 2>/dev/null
}

head1 "services"
if command -v systemctl >/dev/null 2>&1; then
	for u in p96-renderd p96-renderd-hmi mgu-render mgu-render-hmi mgu-renderd idrive7-renderd; do
		st=$(systemctl is-active "$u.service" 2>/dev/null)
		[ "$st" = inactive ] && ! systemctl cat "$u.service" >/dev/null 2>&1 && continue
		pid=$(systemctl show -p MainPID --value "$u.service" 2>/dev/null)
		rs=$(systemctl show -p NRestarts --value "$u.service" 2>/dev/null)
		say "$u: ${st:-unknown}, pid ${pid:-?}, restarts ${rs:-?}"
	done
else
	say "no systemctl"
fi
if [ -f /run/p96-renderd.starts ]; then
	say "p96-renderd starts in the last 10 min (5 and it stops trying): $(wc -w < /run/p96-renderd.starts)"
fi

head1 "processes"
for n in p96-renderd mgu-render mgu-renderd idrive7-renderd HmiMain3D Hmi8; do
	p=$(pidof "$n" 2>/dev/null) && say "$n: $p"
done

head1 "sockets"
for s in /run/p96-renderd/render.sock /run/mgu-render/render.sock /run/mgu-renderd/renderd.sock \
	/dev/shm/display-bridge/bridge.sock /run/wayland/wayland-0 @mgu-renderd-ccu; do
	case $s in
	@*) ;;
	*) [ -e "$s" ] || { say "$s: none"; continue; } ;;
	esac
	i=$(inode_of "$s")
	if [ -n "$i" ]; then
		say "$s: held by$(holders "$i")"
	elif [ -L "$s" ]; then
		say "$s: a link to $(readlink "$s")"
	else
		say "$s: nobody listens"
	fi
done
[ -e /run/mgu-renderd/inputgate ] && say "controller gate file: there (the knob goes to an app)" || say "controller gate file: none (the knob is the HMI's)"

head1 "graphics"
for c in /sys/class/drm/card[0-9]; do
	[ -e "$c/device/driver" ] && say "${c##*/}: driver $(basename "$(readlink "$c/device/driver")")"
done
ls /dev/dri 2>/dev/null | tr '\n' ' ' | sed 's/^/\/dev\/dri: /;s/ $//'; say ""
if [ -r "$LOG" ]; then
	gl=$(grep 'GL: ' "$LOG" | tail -1)
	say "${gl:-no GL line in $LOG yet}"
	case $gl in
	*llvmpipe*|*softpipe*|*swrast*|*Software*) say "software GL: drawn on the CPU" ;;
	esac
fi

head1 "p96-renderd log ($LOG)"
if [ -r "$LOG" ]; then
	say "$(wc -l < "$LOG") lines"
	[ -e "$STATS" ] && say "stats lines on ($STATS is there)" || say "stats lines off ($STATS is not there)"
	say "-- newest stats lines"
	grep ' stats ' "$LOG" | tail -8
	say "-- newest controller lines"
	grep 'controller: ' "$LOG" | tail -5
	say "-- newest warnings and errors"
	grep -E '\] [WE] ' "$LOG" | tail -8
else
	say "no log: p96-renderd has not run since this start"
fi
exit 0
