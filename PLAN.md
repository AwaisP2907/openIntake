# OpenIntake: implementation plan & status

## Architecture (deliberately small)

```
 Action Button / Siri / Share Sheet
            │
     Apple Shortcuts ──(only if needed)──► Use Model (on-device / PCC)
            │  dictionary in / dictionary out
            ▼
   Scriptable: scriptable/OpenIntake.js   ◄── Lock Screen widget, tap → editor
            │  importModule
            ▼
   src/openintake-core.js   (pure JS: parse · resolve · compute · validate · apply)
   src/openintake-starter.js (generated generic foods, per region)
            │
   iCloud Drive/Scriptable/OpenIntake/db.json  (+ backups/, exports/)
```

* **One portable engine file** with no I/O. It's tested in Node and runs
  unchanged in Scriptable.
* **Local parser first, model second.** Common phrases are parsed on their own,
  with no AI call. That's faster and keeps working without Apple Intelligence.
  The model only gets text the parser can't confidently resolve, and its JSON
  output is strictly validated before anything is applied.
* **The AI never produces numbers that get saved.** Nutrition always comes from
  the database. Label values are shown for confirmation first, with sanity
  checks (e.g. calories against macros).
* **Every operation is a pure `apply(db, op) → {db, result}`.** It works on a
  copy and validates the whole database before returning it. On any failure the
  original is untouched. The adapter saves via a temp file, verifies the write,
  keeps a daily backup, then swaps the file in. Success is reported only after
  the save succeeds.

## Data model (db.json)

* `foods[id]`: name, aliases, category, `basis` (nutrients are per this amount
  and unit), `portions` (e.g. `unit` = 60 g, `slice` = 45 g), and nutrients
  (`kcal/protein/carbs/fat`, where `null` means unknown, which is different from 0).
  Also `version`, `state` (raw/cooked/drained/dry), `archived`, `generic` and
  `source` (label, or starter pack + dataset id).
* `recipes[id]`: name, aliases, servings, ingredients (`foodId, amount, unit`).
* `defaults[category]`: food id (e.g. "rice cake" → cinnamon rice cakes).
* `defaultHistory[category]`: earlier defaults, newest last, for "go back to my previous…".
* `settings.region`: which starter pack was used (`US`, `CA`).
* `entries[]`: id, batchId, UTC timestamp, tz offset, local date, meal, original
  amount and unit, **nutrient snapshot**, recipe components, overrides, soft
  delete, edit history, `estimate` flag, `via` (how the name was resolved).
* `journal[]`: snapshots taken before database edits, so they can be reverted.
* `recent[]`: request ids and recent texts, for duplicate protection.

Name resolution order: id/exact name → alias → category default → relative
variant ("old", "previous", "new", "generic") → explicit variant words
("brand b eggs", "raw chicken breast") → confident fuzzy match → ask the user.
Archived foods are skipped but still resolve by id for history and restore.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | Schema + nutrition engine (units, portions, kcal-based amounts, unknown values) | ✅ done, tested |
| 2 | Logging, alias/default resolution, recipes, one-time overrides, corrections, undo | ✅ done, tested |
| 3 | Automated tests (core + simulated Scriptable environment) | ✅ 101 tests |
| 4 | Scriptable storage adapter + Shortcuts protocol | ✅ written, simulator-tested · 📱 needs device |
| 5 | Use Model prompts + strict output validation + local fallback | ✅ written, tested with sample outputs · 📱 prompt quality needs device |
| 6 | Label import (Live Text OCR → model → confirm; deterministic fallback parser) | ✅ written · 📱 needs device |
| 7 | Lock Screen widget (inline/circular/rectangular) + detail editor | ✅ written · 📱 needs device |
| 8 | Siri + install docs | ✅ docs/SHORTCUTS.md · 📱 needs device |
| 9 | Reusable product variants: switch, one-off use, previous/old/new, archive/restore | ✅ done, tested |
| 10 | Generic starter foods (USDA), raw/cooked/drained, estimates, calorie-only | ✅ done, tested |
| 11 | Regional packs | ✅ US · 🛠 Canada (CNF) builder written, data not bundled |
| 12 | One-paste installer, self-test, debug log and report, type-a-command | ✅ simulator-tested · 📱 needs device |

## Tested here vs. needs a real iPhone

**Tested in Node** (`npm test`): parsing, unit conversion, resolution
precedence, defaults, recipe scaling and overrides, corrections, undo and
restore, history preservation, duplicate protection, invalid AI output, missing
values, dates and time zones, atomicity, CSV export. Also the Scriptable glue
(storage recovery, failed writes, the iCloud fallback, the Shortcuts round
trips, widget text) through a mock environment.

**Device only** (still unverified):
- Scriptable `FileManager.iCloud()` behaviour, `move` semantics and iCloud download timing.
- How Shortcuts passes dictionaries and JSON strings to `args.shortcutParameter`.
- Use Model output quality and latency with the prompts in `buildPrompt` / `buildLabelPrompt`.
- Live Text OCR quality on real labels.
- How widgets render on the Lock Screen and how often they actually refresh.
- `Dictate Text` when started from Siri and from the Action Button.
- UITable / Alert interactions in the detail view.
- `Device.locale()` format on iOS (expected like `en_CA`), which picks the region.
- Load time of the ~90 KB `openintake-starter` module in Scriptable and in the widget.
- Installer: `Request` downloads from raw.githubusercontent.com, and `Safari.open` of a `scriptable:///run/…` URL.
- `Pasteboard.copy` / `ShareSheet` from the diagnostics menu.

## Next steps

1. Install on a device and walk through the device-only list above. Fix the prompts as needed.
2. Let you edit label values before saving (currently it's accept or cancel).
3. Voice commands for goals ("set my protein goal to 150").
4. Undo for a specific earlier entry by voice ("delete the oats").
5. Build and bundle the Canadian Nutrient File pack (needs the CNF CSV download;
   this build environment couldn't reach canada.ca).
