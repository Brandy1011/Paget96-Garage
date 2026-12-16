#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Copyright (c) 2026 Danijel Markov (Paget96). Paget96 Garage, p96-player. See NOTICE.
# The test videos: black with a white flash of 0.1 s and a tone at each full second (a higher tone each time), so a test can
# see which second is shown, which is heard, and how far apart they are.
set -e
mkdir -p "$1"; cd "$1"
FF="ffmpeg -v error -y"
pic() { echo "color=black:s=$1:r=30:d=$2,format=yuv420p,drawbox=c=white:t=max:enable='lt(mod(t\,1)\,0.1)'"; }
snd() { echo "aevalsrc='0.5*sin(2*PI*(400+100*floor(t))*t)*lt(mod(t\,1)\,0.1)':s=48000:d=$1"; }
H="-c:v libx264 -preset veryfast -g 60 -pix_fmt yuv420p"
$FF -f lavfi -i "$(pic 1280x720 20)" -f lavfi -i "$(snd 20)" $H -c:a aac -b:a 128k -ac 2 -movflags +faststart a.mp4
cp a.mp4 "a b%č.mp4"
$FF -i a.mp4 -an -c copy pic.mp4
$FF -i a.mp4 -vn -c copy snd.m4a
$FF -i a.mp4 -c copy -f hls -hls_time 2 -hls_list_size 0 vod.m3u8
printf '#EXTM3U\n#EXT-X-TARGETDURATION:20\n#EXTINF:20,\nfile:///media/a.mp4\n#EXT-X-ENDLIST\n' > evil.m3u8
$FF -f lavfi -i "$(pic 640x360 6)" -f lavfi -i "$(snd 6)" -c:v libvpx-vp9 -deadline realtime -cpu-used 8 -g 60 -c:a libopus -ac 2 b.webm
$FF -f lavfi -i "$(pic 640x360 6)" -f lavfi -i "$(snd 6)" -c:v libx265 -preset ultrafast -x265-params log-level=error -c:a ac3 -ac 2 c.mkv
$FF -f lavfi -i "$(pic 1920x1080 6)" -f lavfi -i "$(snd 6)" $H -c:a libmp3lame -ar 44100 -ac 2 d.mkv
$FF -f lavfi -i "$(pic 720x576 6),setsar=64/45" -f lavfi -i "$(snd 6)" -c:v mpeg2video -b:v 4M -g 15 -c:a mp2 -ac 2 e.ts
$FF -f lavfi -i "testsrc2=s=1280x720:r=60:d=15,noise=alls=12:allf=t" -f lavfi -i "$(snd 15)" $H -b:v 6M -maxrate 8M -bufsize 8M -c:a aac -ac 2 heavy.mp4
echo "not a video at all, only words" > f.mp4
