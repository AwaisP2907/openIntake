# OpenIntake

A voice-first nutrition tracker for iPhone that you barely notice. Teach it your
foods once, say what you ate, and glance at the Lock Screen.

- **No app, no server, no subscription.** It's built from Apple Shortcuts, the free
  [Scriptable](https://scriptable.app) app and a single JSON file in your iCloud Drive.
- **AI understands; code calculates.** Apple's built-in *Use Model* action is only
  called for phrases the local parser can't handle. Every number comes from your
  food database or from what you said, never from the model's imagination.
- **Works on day one.** About 140 common generic foods (eggs, fruit, vegetables,
  meat, rice, dairy, oils…) are built in, from public-domain USDA data. Your own
  products are added as you go and kept for good.
- **Your data stays yours.** It's readable JSON with daily backups and CSV export.

```
"Oats for breakfast and two energy bars"
→ Logged Oats (457 kcal, 40 g protein), 2 × Orchard Energy Bar (360 kcal, 8 g protein).
  Today: 817 kcal, 48 g protein.
```

## What you can say

| Say | What happens |
|---|---|
| "Two protein bars" · "175 grams of chicken" · "200 calories of rice cakes" | Logs it right away if it's unambiguous. If not, asks which one. |
| "Usual lunch but only 10 grams of cheese" · "…without cheese" · "…with rye bread instead of sourdough" | One-time change. The saved recipe is not modified. |
| "Actually, that was three" · "Undo" | Fixes or removes your last entry. Removed entries can be restored. |
| "How much protein have I had today?" · "What did I eat yesterday?" | Answers out loud. |
| "Make Brand B eggs my default" · "Switch back to generic eggs" · "Use my old protein bars again" · "Go back to my previous yogurt" | Switches which saved product a word means from now on. Nothing is deleted and past entries don't change. |
| "For this meal, use cheddar rice cakes" · "2 Brand A eggs" | Uses that product for this entry only. Your default stays. |
| "What yogurts do I have saved?" · "Archive my old protein bars" · "Bring back my old protein bars" | Lists variants, hides one (history keeps it), or restores it. |
| "Restaurant burger, about 900 calories and 40 grams of protein" · "Pad thai 700 calories" · "500 calories" | Logs an **estimate** with only the numbers you said. The rest stays *unknown* and totals say so. |
| "When I say brekkie bar I mean choc bar" · "Save this lunch as my usual lunch" | Changes your database. Asks before overwriting anything. |
| Share a photo of a nutrition label | Reads it, shows you the values, and saves the food once you confirm. |

## Install (about 10 minutes, on your iPhone)

Requirements: iOS 26. Apple Intelligence is needed for the *Use Model* action;
without it, common phrases ("2 eggs", "150 g chicken breast", "undo") still work.

1. **Install [Scriptable](https://apps.apple.com/app/scriptable/id1405459188)** (free) from the App Store.
2. **Run the installer.** In Scriptable, tap **＋**, paste the contents of
   [`scriptable/Install OpenIntake.js`](scriptable/Install%20OpenIntake.js),
   name it *Install OpenIntake* and tap ▶︎. It downloads the three OpenIntake
   scripts from this repository and then runs a self-test. Every line should
   show ✅. Run the installer again any time to update; your data is never touched.
3. **Try it without any shortcut.** Open the *OpenIntake* script and tap
   **＋ Type a command**, then type `two eggs and a banana`. If that logs, the
   engine and storage work.
4. **Make the Food shortcut**: one **Open URLs** action with `scriptable:///run/OpenIntake?view=voice`. That's it. (A fuller version with Apple's AI is in [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md).)
   Run it and say **"self test"**. The answer shows exactly what the shortcut
   passed in and checks everything again.
5. Optional: the label-photo shortcut, the Siri totals shortcut and the Lock Screen
   widget (same document).

Your data is stored in *iCloud Drive › Scriptable › OpenIntake*. If iCloud is
unavailable, it's kept on the device instead. Daily backups go to `backups/`
(the last 30 are kept). To try sample data, copy
[`examples/example-db.json`](examples/example-db.json) there as `db.json` (the
sample foods are fictional).

<details><summary>Installing without the installer</summary>

Create three scripts in Scriptable with exactly these names and paste the
files into them: **openintake-core** ← `src/openintake-core.js`,
**openintake-starter** ← `src/openintake-starter.js` (large; copying the file into
*iCloud Drive › Scriptable* from a computer is easier), **OpenIntake** ←
`scriptable/OpenIntake.js`.
</details>

## When something doesn't work

Open the **OpenIntake** script in Scriptable › **Diagnostics**:

- **Run self-test**: checks the files, versions, storage, region, the engine, and
  what the last Shortcut run received.
- **Share debug report**: copies a report to the clipboard. Paste it into a
  GitHub issue or a message. It includes the last 40 runs (what you said, what
  Apple's model answered, what happened) but not your food database.
- **Type a command**: the Food shortcut's logic without Shortcuts, to tell a
  shortcut problem from an engine problem.

Every run is also recorded in *Scriptable › OpenIntake › debug-log.txt* (the last 300 runs).

| What you see | Likely cause | Fix |
|---|---|---|
| "openintake-core is missing" · widget shows *Setup ⚠︎* | Scripts not installed or renamed | Run *Install OpenIntake* again |
| Self-test: "…but OpenIntake is 0.x" | Files from different versions | Run *Install OpenIntake* again |
| Self-test: "Received no input" | Run Script's Input Type is None, or no Text action above it | Input Type **Text**, with a **Text** action right above (docs/SHORTCUTS.md) |
| The script name vanishes from Run Script | Input Type set to *Dictionary* | Use **Text**; OpenIntake doesn't need dictionaries |
| "arrived too late (or out of order)" | The Use Model step ran more than 10 minutes later, or out of order | Say it again |
| Install failed: HTTP 404 | Repository name wrong or private | Use owner/name of a public repository |
| Widget shows old numbers | iOS refreshes widgets when it chooses | Tap the widget for current data |
| Unknown food | It's not saved yet | Share a label photo, or say "…, about 300 calories" |

## Generic foods, products and estimates

**Generic foods** come with the app, per 100 g with standard portions (a large
egg is 50 g, a medium banana 118 g, a tablespoon of olive oil 13.5 g, a cup of
2% milk 244 g). They are used when you haven't registered something more
specific. The state matters and is never assumed:

- Raw vs cooked meat and fish (cooked chicken breast is 165 kcal/100 g, raw 120).
  "200 g chicken breast" asks which, and remembers your answer for next time.
- Dry vs cooked grains and pasta (100 g of dry white rice is 365 kcal, cooked 130).
- Canned fish and beans are the **drained** weight.

**Your products** (from a label photo) are kept indefinitely. Register a new
brand and the old one stays saved: switch between them, use one just this once,
archive one you stopped buying, and bring it back later without a new photo.
"Generic eggs" always means the built-in average.

**Estimates** are for restaurant meals and anything you can't weigh. They use
only the numbers you say (or, if you explicitly ask "estimate a slice of pizza",
the model's guess, clearly marked). They're shown with `~` and totals say
"includes estimates". An unknown value is never counted as zero.

### Regions

On first run the region comes from your iPhone's region setting and picks the
starter pack:

| Region | Source | Status |
|---|---|---|
| United States (and everywhere else for now) | USDA FoodData Central, SR Legacy | ✅ bundled |
| Canada | Canadian Nutrient File (Health Canada) | 🛠 builder ready, data not yet bundled; uses USDA meanwhile and tells you |

To change it later, run OpenIntake with `{ "cmd": "region", "region": "CA" }`.
Your own foods and past entries are never changed by this.

To build the Canadian pack yourself, download the CNF CSV files from
Health Canada's site and run:

```bash
node tools/build-starter.js --usda <SR Legacy CSV folder> --cnf <CNF CSV folder>
```

The CNF loader in `tools/build-starter.js` hasn't been run against the real
files yet: check its output before relying on it. Any food the CNF lacks falls
back to USDA and is labelled as such.

### Data sources and attribution

- **USDA FoodData Central** (SR Legacy, April 2018): U.S. Department of
  Agriculture, Agricultural Research Service. Public domain (CC0 1.0). Each
  generic food stores its FDC id and the original USDA description in `source`.
- **Canadian Nutrient File** (when built): Health Canada, under the Open
  Government Licence – Canada. Attribution is stored the same way.

Generic values are averages. A specific product's label is always more accurate.

## Food database basics

Each food stores nutrients per a **basis** (e.g. per 100 g, or per 1 unit) plus optional
**portions** for converting other units:

```json
{ "id": "f_bar_choc", "name": "Brightfield Chocolate Protein Bar", "category": "protein bar",
  "aliases": ["choc bar"], "basis": { "amount": 1, "unit": "unit" },
  "portions": { "unit": { "amount": 60, "unit": "g" } },
  "nutrients": { "kcal": 210, "protein": 20, "carbs": 18, "fat": 7 } }
```

- `null` means **unknown**. It is never treated as 0, and totals are flagged as incomplete.
- `category` groups variants (all your egg products share `"egg"`). `defaults` maps a
  category to the food it means right now, e.g. `"rice cake": "f_ricecake_cin"`, and
  `defaultHistory` remembers earlier choices so "go back to my previous…" works.
  "Cheddar rice cakes" still picks the cheddar ones explicitly.
- `archived: true` hides a food from matching without deleting it.
- `state` is `raw`, `cooked`, `drained`, `dry`, …; generic foods have `generic: true`
  and a `source` with the dataset id.
- Every logged entry stores its own nutrition snapshot, so editing a food never
  changes your past totals.

## Development

```bash
npm test
```

```bash
node tools/cli.js "usual lunch but only 10 grams of cheese"
```

To rebuild the starter pack from the USDA SR Legacy CSV download
(`FoodData_Central_sr_legacy_food_csv_2018-04.zip`, unzipped):

```bash
node tools/build-starter.js --usda <folder>
```

The food list and portions are in `tools/starter-spec.js`.

`src/openintake-core.js` is the portable engine: plain JavaScript, no
dependencies, no I/O. `scriptable/OpenIntake.js` holds everything iOS-specific.
`test/scriptable-sim.js` runs the Scriptable script in Node against mocked APIs.
See [PLAN.md](PLAN.md) for the architecture, status, and what still needs testing on a real iPhone.

Don't commit personal data. `data/`, `db.json`, `backups/` and `exports/` are git-ignored.

## License

MIT
