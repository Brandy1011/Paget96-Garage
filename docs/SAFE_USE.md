# Using Paget96 Garage safely

## What each app is

Each line comes from the apps' own READMEs and [DATA.md](DATA.md). Where those say nothing, the table says "not
stated" instead of guessing.

| App | Kind | Changes the car | Needs internet | iDrive | Tried on a car |
| --- | --- | --- | --- | --- | --- |
| Datalog | app | yes, only when you tap and confirm: xDrive off and on (cars where it is confirmed); a temporary engine unit identifier for the ethanol share, off until you turn it on | no | 7 and 8 | yes, iDrive 7 (BMW G20, B48): touch, the side menu and live values |
| Electric | app | yes: the driving mode helpers for plug-in hybrids | no | 7 and 8 | not yet |
| Exhaust | app | yes: the exhaust flap | no | 7 and 8 | yes, iDrive 7 (BMW G20, B48): touch, the side menu and live values |
| Health | app | yes, only when you tap and confirm: clearing faults, resetting service items | only for Describe faults, when you tap it | 7 and 8 | yes, iDrive 7 (BMW G20, B48): touch, the side menu and live values |
| HUD | app | no | only for speed limit maps, while Speed limit is on | 7 and 8 | not stated |
| Lights | app | yes: the ambient colour; light shows only while the car stands still | no | 7 and 8 | not yet |
| Road Conditions | app | no | no | 7 and 8 | not yet |
| Standby | app | yes: the steering wheel heating from the favourite button, off until you choose it | no | 7 and 8 | yes, iDrive 7 (BMW G20, B48): touch, the side menu and live values |

"Tried on a car" covers what that line names, not every function of the app. iDrive 8 is not tried on a car yet for
any app. Every app is an app run by the MGU Store in its own folder under the head unit's rules; none of them is a root
tool that changes the head unit itself. Every interface each app asks for is in [DATA_TABLE.md](DATA_TABLE.md).

## Start here safely

1. **Back up your coding before you open the head unit for the MGU Store.** Flashing a debug image can wipe the coding
   and the digital key pairings; restore the coding from your backup instead of flashing again. (This step comes from
   the community's notes on the MGU, not from our own tests.)
2. **Prefer apps over root tools.** An app runs in its own folder under the head unit's rules; a root tool changes the
   head unit itself.
3. **Check that BMW's own warning lights and messages still show** after you install anything that draws over the
   car's screens.
4. **Know the undo of every tool before you use it.** In Garage every change to the car is listed in
   [DATA.md](DATA.md), asks before it acts (or follows a rule you set up), and keeps a backup first where there is
   something to back up.
5. **Send a report when something looks wrong** (Settings, in every app): you see every line before the QR code is made.
