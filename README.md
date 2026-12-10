# OpenIntake

A voice-first nutrition tracker for iPhone that you barely notice. Teach it your
foods once, say what you ate, and glance at the Lock Screen.

- **No app, no server, no subscription.** It's built from Apple Shortcuts, the free
  [Scriptable](https://scriptable.app) app and a single JSON file in your iCloud Drive.
- **AI understands; code calculates.** Apple's built-in *Use Model* action is only
  called for phrases the local parser can't handle. Every number comes from your
  own food database, never from the model.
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
| "Change my default rice cakes to cinnamon" · "When I say brekkie bar I mean choc bar" · "Save this lunch as my usual lunch" | Changes your database. Asks before overwriting anything. |
| Share a photo of a nutrition label | Reads it, shows you the values, and saves the food once you confirm. |

## Install (about 15 minutes, on your iPhone)

Requirements: iOS 26 with Apple Intelligence for the *Use Model* action.
Without it, common phrases still work through the built-in parser.

1. Install **Scriptable** from the App Store.
2. In Scriptable, create a script named **openintake-core** and paste the contents of
   [`src/openintake-core.js`](src/openintake-core.js).
3. Create a script named **OpenIntake** and paste [`scriptable/OpenIntake.js`](scriptable/OpenIntake.js).
4. Build the shortcuts and add the widget: [`docs/SHORTCUTS.md`](docs/SHORTCUTS.md).
5. Add your foods by sharing nutrition label photos to **Add Food Label**.
   To try it first with sample data, copy [`examples/example-db.json`](examples/example-db.json)
   to *Files › iCloud Drive › Scriptable › OpenIntake › db.json*. The sample
   foods are fictional.

Your data is stored in *iCloud Drive › Scriptable › OpenIntake*. If iCloud is
unavailable, it's kept on the device instead. Daily backups go to `backups/`
(the last 30 are kept).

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
- `defaults` maps a category to the food it means by default, e.g. `"rice cake": "f_ricecake_cin"`.
  "Cheddar rice cakes" still picks the cheddar ones explicitly.
- Every logged entry stores its own nutrition snapshot, so editing a food never
  changes your past totals.

## Development

```bash
npm test
```

```bash
node tools/cli.js "usual lunch but only 10 grams of cheese"
```

`src/openintake-core.js` is the portable engine: plain JavaScript, no
dependencies, no I/O. `scriptable/OpenIntake.js` holds everything iOS-specific.
`test/scriptable-sim.js` runs the Scriptable script in Node against mocked APIs.
See [PLAN.md](PLAN.md) for the architecture, status, and what still needs testing on a real iPhone.

Don't commit personal data. `data/`, `db.json`, `backups/` and `exports/` are git-ignored.

## License

MIT
