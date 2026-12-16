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
