# Building the Shortcuts by hand

The Shortcuts app can't import shortcuts generated outside it (Apple requires
shortcut files to be signed, and that only happens on Apple devices). So build
these three shortcuts once on your iPhone by following the steps exactly.
Action names are as they appear in the Shortcuts action search on iOS 26.

Conventions:
- **R** is a variable holding the latest output of the OpenIntake script.
- "Run OpenIntake with X" means: add the Scriptable action **Run Script**, choose
  script **OpenIntake**, set **Parameter** to X, and turn **Run In App** off.
- "Get `key`" means: add **Get Dictionary Value**, set *Get* to **Value**, *Key*
  to `key`, and *Dictionary* to **R**.

All three shortcuts talk to the same database, so anything you log by voice
shows up in the widget and the editor.

**Checking your work:** after building a shortcut, run the Food shortcut and
say "self test". If something's wrong, open the OpenIntake script ›
Diagnostics › Share debug report: it shows exactly what each shortcut sent.

---

## 1. "Food": voice logging, corrections and questions

This one shortcut handles everything you can say: "two protein bars",
"actually that was three", "undo", "how much protein have I had today",
"make Brand B eggs my default", "for this meal use cheddar rice cakes",
"what yogurts do I have saved", "restaurant burger about 900 calories",
"save this lunch as my usual lunch".

1. **Dictate Text**. Set *Stop Listening* to **After Pause**.
2. **Dictionary** with two Text keys:
   - `cmd` = `log`
   - `text` = *Dictated Text*
3. Run OpenIntake with *Dictionary*.
4. **Set Variable**: name `R`, input *Script Result*.
5. Get `status`.
6. **If** *Dictionary Value* **is** `need_model`:
   1. Get `prompt`.
   2. **Use Model**. Set *Model* to **On-Device** (or **Private Cloud Compute** for
      better accuracy), the prompt to *Dictionary Value*, *Output* to **Text**,
      and leave *Follow Up* off.
   3. **Dictionary** with Text keys `cmd` = `log`, `text` = *Dictated Text*,
      `model` = *Response*.
   4. Run OpenIntake with *Dictionary*.
   5. **Set Variable** `R` to *Script Result*.
7. **End If**.
Steps 1–7 and 10 alone already work. If a food is ambiguous, the answer lists the
options ("Which rice? Options: White rice, cooked; …") and you say it again more
precisely. Steps 8–9 add tap-to-answer questions and confirmations (needed for
archiving foods and other changes that ask first):

8. **Repeat** **3** times (one round per question it might need to ask):
   1. Get `status`.
   2. **If** *Dictionary Value* **is** `choose`:
      1. Get `options`. Then **Choose from List** on it, with *Prompt* = `Which one?`.
      2. Get `choices`. Then add **Get Dictionary Value**: *Value* for key
         *Chosen Item* in that *Dictionary Value*.
      3. **Dictionary**: `cmd` = `log`, `text` = *Dictated Text*,
         `op` = the *Dictionary Value* from the previous step.
      4. Run OpenIntake with *Dictionary*. Then **Set Variable** `R` to *Script Result*.
   3. **Otherwise**:
      1. Get `status`. Then **If** *Dictionary Value* **is** `confirm`:
         1. Get `message`. Then **Show Alert** with that message. Keep
            *Show Cancel Button* on: tapping Cancel stops the shortcut and
            nothing changes.
         2. Get `confirm`. Then **Dictionary**: `cmd` = `log`, `text` = *Dictated Text*,
            `op` = *Dictionary Value*.
         3. Run OpenIntake with *Dictionary*. Then **Set Variable** `R` to *Script Result*.
      2. **End If**.
   4. **End If**.
9. **End Repeat**.
10. Get `message`. Then **Show Result** with *Dictionary Value*. Siri reads it
    aloud when the shortcut runs through Siri.

**Action Button:** Settings › Action Button › Shortcut › **Food**.
**Siri:** "Hey Siri, Food". You'll then be asked to dictate.

**No Apple Intelligence?** Delete steps 6.1–6.2 and set `model` to an empty
Text. Common phrases still work through the built-in parser, and anything else
returns "couldn't understand" without logging anything.

---

## 2. "Add Food Label": photo of a nutrition label

1. Open the shortcut's settings (the ⓘ button) and turn on **Show in Share
   Sheet**. Set *Receive* to **Images** only. Under *If there's no input*,
   choose **Ask For** › **Photos**.
2. **Extract Text from Image** with *Shortcut Input*. This uses on-device Live
   Text. The on-device model can't read images itself, so it gets the text instead.
3. **Ask for Input**: *Text*, prompt `Anything to add? (name, "make it my default", "replaces my old bars")`,
   default answer ` ` (a single space so you can just tap Done).
4. **Dictionary**: `cmd` = `label`, `ocr` = *Text from step 2*, `note` = *Provided Input*.
5. Run OpenIntake with *Dictionary*. Then **Set Variable** `R`.
6. Get `status`. **If** it **is** `need_model`:
   1. Get `prompt`. Then **Use Model** (Private Cloud Compute recommended here)
      with *Output* **Text**.
   2. **Dictionary**: `cmd` = `label`, `ocr` = *Text*, `note` = *Provided Input*, `model` = *Response*.
   3. Run OpenIntake. Then **Set Variable** `R`.
7. **End If**.
8. Get `status`. **If** it **is** `confirm`:
   1. Get `message`. Then **Show Alert** with it (Cancel on). Read the numbers
      against the label before tapping OK.
   2. Get `confirm`. Then **Dictionary**: `cmd` = `label`, `op` = *Dictionary Value*.
   3. Run OpenIntake. Then **Set Variable** `R`.
9. **End If**.
10. Get `message`. Then **Show Result**.

Use it from the Photos or Camera share sheet: tap Share › **Add Food Label**.
If the values are wrong, tap Cancel and try again with a straighter photo.
An in-place value editor is on the roadmap.

---

## 3. "Food Today": quick totals for Siri

1. **Dictionary**: `cmd` = `summary`.
2. Run OpenIntake with *Dictionary*.
3. **Get Dictionary Value** `message` in *Script Result*. Then **Show Result**.

"Hey Siri, Food Today" reads out calories, protein, carbs and fat. For
"undo" or a single nutrient, use the **Food** shortcut and say it.

Optional: an "Export Food Data" shortcut with `cmd` = `export` writes CSV and
JSON files to Files › iCloud Drive › Scriptable › OpenIntake › exports.

Optional: a "Food Region" shortcut. **Dictionary** with `cmd` = `region` and
`region` = `CA` (or `US`), then Run OpenIntake and **Show Result**. You only
need this if your iPhone's region isn't where you shop. Generic foods switch to
that region's data; your own foods and past entries don't change.

---

## Lock Screen widget

1. Long-press the Lock Screen › **Customize** › **Lock Screen** › tap the widget area.
2. Add **Scriptable** in the size you want (circular, rectangular, or the inline
   slot above the clock).
3. Tap the new widget to configure it. Set *Script* to **OpenIntake** and
   *When Interacting* to **Run Script**. Optionally set *Parameter* to `noprotein`
   to show calories only.

Tapping the widget opens today's entries. Tap an entry to change its amount or
delete it. Deleted entries stay listed, greyed out, and can be restored. Use ◀︎ ▶︎
to move between days.

**Refresh limits:** iOS decides when widgets refresh. The script asks for a
refresh every 15 minutes and just after midnight, but iOS may wait longer, and
Shortcuts has no way to force a Scriptable widget to update. After you log
something, the widget can lag for a while. Opening the detail view always shows
current data.
