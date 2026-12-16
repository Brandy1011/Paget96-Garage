# Fault words for Health

Health's "Describe faults" downloads one file per control unit from here, `faults/<unit address in hex>.json`
(for example `40.json` for the body controller), and keeps it on the head unit:

```json
{ "801C20": ["Short name", "The plain words, one line"] }
```

- The code is the unit's three byte fault code in upper case hex, as Health shows it.
- The short name is at most 60 characters, the words at most 300. Anything else is dropped by the app.
- The words are our own, written for each code: what it means and, where it helps, what to look at. They are not
  copied from any maker's tables.
- `MANIFEST.json` counts the rows of every file and says where the words come from (origin, licence, how they are
  made). `tests/p96_health_faults.test.js` fails when a file holds another count or a code twice: write the new count
  there when you add or remove words on purpose.
- Nothing about a car is sent to fetch them: the app asks for the unit's file, not for its codes.

Two optional sections, kept apart from the codes (no file carries them yet; each is added only from a source checked
for that unit, never guessed from another unit):

```json
{
  "_status": ["Failing now", null, null, "Stored", null, null, null, "Lamp on"],
  "_frames": { "1700": [ { "name": "Engine speed", "at": 0, "len": 2, "mul": 1, "div": 4, "add": "", "unit": "rpm" } ] }
}
```

- `_status`: the unit's own words for the eight status bits, bit 0 first, at most 60 characters each; `null` keeps
  Health's usual words for that bit. The same bit reads differently on two units, so these are per unit.
- `_frames`: the freeze frame fields of each record identifier (four hex digits): the field's bytes from `at`, `len`
  of them (1 to 4, big endian, unsigned), value = raw x `mul` / `div` + `add`, an empty `div` is 1 and an empty `add`
  0, `unit` at most 10 characters. A field without `mul` keeps its name and shows its raw bytes, as the form cannot
  say its value. At most 16 fields per identifier; the details show the first seven.
