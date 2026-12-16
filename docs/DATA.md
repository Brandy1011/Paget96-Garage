# Paget96 Garage and your data

Short version: the apps read your car to show it to you, keep what they learn on the head unit, and send nothing
anywhere by themselves. There is no account, no analytics, no ads and no tracking in any Paget96 Garage app.

## What stays in the car

Everything an app reads or works out is kept only in its own folder on the head unit: your settings, the engine it
found, runs, laps, trips, charges, fault history, service intervals, backups made before a change to the car, and
the app's log. Uninstalling an app from the MGU Store removes its folder with it.

## What the apps read

Each app asks the head unit only for the values its own pages show, and lists them in its `app.json`. Most are the
car's own broadcasts: speed, engine speed, temperatures, pressures, the gear, the drive mode, the ambient light
colour, the outside temperature. Health, Exhaust, Lights and Datalog also ask the car's control units directly, the
way a workshop tester does, for faults, service items, the exhaust flap, the lights' coding and engine values. For
the 3D car's paint (Car colour, Auto detect), an app reads the car's vehicle order once, and the head unit's own coding
file for the series, the trim line and a paint number; the model and the paint code are kept with the app's settings.

Two things are worth naming:

- **Your location.** Datalog reads it only while a lap timer session runs, to know where the start line is; the
  track it learns stays on the head unit, and the roads it draws under the track come from the HUD's map already
  stored in the car. HUD reads it only while its Speed limit switch is on (off until you turn it on), to find the
  road you are on in an OpenStreetMap map stored in the car; it is kept in memory only. Your position is never
  written to the log, never put in a report and never sent anywhere. The HUD shows the turns of the route your car
  or phone is already guiding, and keeps nothing of it.
- **The VIN.** Only Health keeps it, to tell one car from another when the same head unit sees more than one. It
  stays on the head unit. A report includes it only if you tick "Add the VIN", and a VIN in a log line is
  replaced by `<VIN>`. On a V8 whose engine unit does not say which engine it is, the other apps read the VIN once
  and keep only its first three letters, the maker code (WBS means BMW M GmbH), to know an M car's rev limit from
  the others; the rest is dropped at once.

No app asks for your phone's contacts, calls or messages. Every app's manifest does list the head unit's
UserAccount interface (the BMW account's name and ids), because the kit adds it to every app with the other parts the
head unit needs to start, show and stop an app; no Garage app's own code reads it.

Every interface each app asks for, with the app's own reason and whether it only reads or may also write or call, is in
[DATA_TABLE.md](DATA_TABLE.md), made from the apps' `app.json` files.

## What can leave the car, and only when you ask

- **Send a report** (Settings, in every app). The app shows a QR code with a GitHub "new issue" link that is already
  filled in. Before the code is made you see every line it carries: the app and its version, iDrive 7 or 8 and the
  head unit's firmware, the engine the app found, the settings you changed, and the newest few warnings from the
  log. Your phone opens the link, and nothing is sent until you press Submit on GitHub, from your own account. The
  car sends nothing.
- **Logs as QR codes** (Settings, in every app). The app's log, shown on screen as QR codes for you to photograph.
  Nothing is sent.
- **Describe faults** (Health only). The words for fault codes, downloaded from our own pages on GitHub
  (paget96.github.io), only when you tap the button and only through the MGU Store's Internet uplink and your
  phone. Health downloads the whole list for a control unit; your codes, your VIN and anything else about the car
  are not sent.
- **Speed limit maps** (HUD only, while Speed limit is on). When the car is in a region the HUD has no map for, it
  downloads that region's map once from this repository's releases on GitHub, through the MGU Store's Internet
  uplink and your phone. The region is picked in the car from a list it downloads first; your position is not sent.
  The map is checked before it is used and then kept in the car.
- **Support the work** (About, in every app). A QR code to our donation page. Nothing is sent.

For those two downloads the names (github.com, paget96.github.io) are looked up through your phone's name servers,
and through public ones (1.1.1.1 and 8.8.8.8) when the phone's refuse. Like any website, GitHub and those name
servers see the internet address of the phone connection that asks, and nothing else about you or the car.

No other Paget96 Garage app uses the internet at all; only Health and HUD declare it in their `app.json`. Video, still
in development and not in the Store, plays the video links you add to it.

## What the apps change on the car

Reading is the default. An app changes something on the car only where its own README says so, only when you tap
and confirm (or turn on a rule you set up), with the safeguards written there, and with a backup first where there
is something to back up. Today that is: clearing faults and resetting service items (Health), the exhaust flap
(Exhaust), xDrive off and back on, or off until the next ignition (Datalog, on the cars where it is confirmed), a
temporary data identifier in the engine unit to read the ethanol share from an MHD flex fuel map, cleared when you
leave (Datalog, off until you turn it on), the steering wheel heating from the favourite button (Standby, off until
you choose it), the driving mode helpers for plug-in hybrids (Electric), and the ambient colour, and light shows
only while the car stands still (Lights). The same list, app by app, with a few safe-use steps, is in
[SAFE_USE.md](SAFE_USE.md).

## Installing and updating

The apps are installed and updated by the MGU Store, which downloads them from this repository's releases on
GitHub. That download is the Store's own, under its own rules; the apps add nothing to it.

## Check it yourself

All of this is open source. What each app reads is in its `apps/<id>/app.json`; what a report carries is in
`lib/report.js`; the only internet use is `apps/p96_health/online.js` and `apps/p96_hud/mapget.js`. Questions: open
an [issue](https://github.com/Paget96/Paget96-Garage/issues).
