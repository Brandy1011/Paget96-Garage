# Video

**Paget96 Garage by Danijel Markov (Paget96).** Still being built: not in the Store as a download yet. The Store lists
it as "In development. Free when it is ready." with no download, on iDrive 7 only: its player is built and tried for
iDrive 7 so far, so on an iDrive 8 it shows as not available.

Your video links, kept in the car. Add a link from your phone, give it a name, and it stays in the app with its
folder, a star for your favourites and the place where you stopped.

![Video working](../../docs/media/p96_video/video.gif)

| My links | Add a link |
|---|---|
| ![](../../docs/media/p96_video/links.png) | ![](../../docs/media/p96_video/add.png) |
| **YouTube** | **A link** |
| ![](../../docs/media/p96_video/youtube.png) | ![](../../docs/media/p96_video/video.png) |

## What a link can be

- A video file from a link: MP4, MKV, WebM.
- A live stream: m3u8.
- A whole list: m3u, each entry its own video.
- YouTube: a video, a playlist or a channel (a playlist or a channel starts with its first video). Videos that need
  a sign in do not play.

Netflix, HBO, Disney+, Prime and other protected services do not play: their video is encrypted and needs a licensed
player, and a link does not change that.

## Pages

- **My links**: your links as tiles, with filters for Live streams, your folders and Favourites once there are some.
  Tap one to open it: Favourite, Remove (tap twice) and the player's row: previous, 10 s back, play or pause, 10 s
  on, next (in the list the filter shows). Parked, the picture fills the screen with the same row over it. When the
  connection goes, the video starts again where it stopped, five times before it gives up.
- **Add a link**: a QR code. Scan it with your phone, paste the link on the page that opens, give it a name and a
  folder if you like. The phone and the car must be on the same network (the car on your Wi-Fi or your phone's
  hotspot). The page on the local network runs only while Add a link is on the car's screen, its address carries a new
  code every time, and it closes after 10 wrong codes. Without a phone, **Type the link** opens a keyboard on the
  screen for a finger or the iDrive controller, with keys for the pieces every address has (https://, www., .com) and
  a line that says what the address is before it is saved.
- **YouTube**: search YouTube without signing in. Tap Search, type what to look for on the screen's keyboard, and the
  videos found show as tiles with their channel and length. Tap one to play it; **Save to my links** keeps it with
  your links. A search is not kept.
- **USB stick**: with a stick in, My links gets the filter USB stick with the video files on it (MP4, MKV, WebM, MOV,
  TS, AVI), up to 300, a few folders deep. They are read from the stick and never
  written to; they are not kept as links and go when the stick is taken out, but each one continues where it stopped
  when the same stick comes back. No internet needed.

## Only while parked

The picture shows only while the car stands, by its own speed, for 5 seconds. As soon as the car moves the picture goes
and the sound goes on. When the car sends no speed, or its code for no value, the app stays on the safe side: sound only. There is no switch for
the picture while driving.

## What it reads from the car

Only the speed (for the picture), day or night and the cluster's clock, and the ambient light's colour for the shared
look. It asks no control unit anything and writes nothing to the car. The links are kept in the app's own folder in the
car and are sent nowhere. From a USB stick it only reads the list of video files; where the head unit mounts a stick
is not known yet, so the app looks in a few usual places and its log says which ones it found. A YouTube search goes
to YouTube and nowhere else; its words are not kept in the car or written to the log.

## The player

Video plays through **p96-player** ([player/](../../player/README.md)), a tool of its own that the MGU Store installs with
the app. It decodes in the head unit's processor, up to the height of the screen (720), and hands the picture to the Garage renderer. The sound goes to
the car's speakers through the car's own audio manager, only while something plays: choose the radio or another source,
or take a call, and the video pauses. Play takes the speakers back. The volume is the car's own; the app never sets it. The
controls over the whole screen picture go after 5 seconds; a tap brings them back.

## Settings

Continue where I stopped (on by default), and the settings every Paget96 Garage app shares.

## Not there yet

- A drive with it: the player, its sound and YouTube are tried on a PC, not yet in a car. The sound service starts with
  the head unit, so restart the head unit once after the first install; until then the page says there is no sound yet.
- When YouTube changes something, YouTube can stop working for a while, until Video is updated.
- A USB stick on a car: the places the app looks for one are a guess until a drive with a stick in shows in the log
  where the head unit mounts it.
