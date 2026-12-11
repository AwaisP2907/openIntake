# Building the Shortcuts by hand

The Shortcuts app can't import shortcuts made outside it (Apple requires them
to be signed on an Apple device), so build these once on your iPhone. Action
names are as they appear in the Shortcuts search on iOS 26 with Scriptable 1.8.

## The one action you'll use a lot: "Run OpenIntake"

Wherever these steps say **Run OpenIntake**, add Scriptable's **Run Script** action and set:

- **Run** *saved script* **named** **OpenIntake**
- **Input Type**: **Text** (or **None** where a step says so)
- **Show When Run**: off · **Open When Run**: off

> **If the script name disappears when you pick an Input Type** (a bug in
> Scriptable 1.8's action), use the clipboard instead: keep **Input Type: None**,
> and replace each **Text** action below with **Copy to Clipboard** of a Text
> that starts with `oi: ` (e.g. a Text action `oi: [Dictated Text]`, then
> **Copy to Clipboard**). OpenIntake reads only text starting with `oi:` and
> clears it afterwards. If iOS asks whether Scriptable may paste, choose
> **Allow** (Settings › Apps › Scriptable › Paste from Other Apps › Allow).

It always sends **plain text**: the text from the action directly above it.
That's why every Run OpenIntake below comes right after a **Text** action.
(Choosing *Dictionary* as the Input Type makes the script name disappear in
this version of the action, so OpenIntake doesn't use dictionaries.)

Its answer, *Script Result*, is a dictionary. Read it with **Get Dictionary
Value** (*Get* **Value** for **Key** … in *Script Result*). After each Run
OpenIntake, add **Set Variable** `R` = *Script Result*, so later steps can
always read the latest answer from `R`.

**Check your work:** run the Food shortcut and say "self test". The answer
should start with "Received text". Anything wrong? Open the OpenIntake script ›
Diagnostics › Share debug report.

---

## 1. "Food": voice logging, corrections and questions

Handles everything you can say: "two eggs and a banana", "actually that was
three", "undo", "how much protein have I had today", "make Brand B eggs my
default", "restaurant burger about 900 calories", "self test".

**Basic version (steps 1–5): enough to start.**

1. **Dictate Text**. *Stop Listening*: **After Pause**.
2. **Text**: insert the *Dictated Text* variable (it's the only thing in it).
3. **Run OpenIntake** (Input Type **Text**). Then **Set Variable** `R` = *Script Result*.
4. **Get Dictionary Value**: key `status` in `R`. Then **If** *Dictionary Value* **is** `need_model`:
   1. **Get Dictionary Value**: key `prompt` in `R`.
   2. **Use Model**: *Model* **On-Device** (or **Private Cloud Compute**, more
      accurate, needs internet), prompt = *Dictionary Value*, *Output* **Text**.
   3. **Text**: insert *Response*.
   4. **Run OpenIntake** (Text). Then **Set Variable** `R` = *Script Result*.
   
   **End If**.
5. **Get Dictionary Value**: key `message` in `R`. Then **Show Content** (called *Show Result* on older iOS) with it.
   (Siri reads it aloud.)

With just this, if a food is ambiguous the answer lists the options ("Which
rice? Options: White rice, cooked; …"): run it again and say it more precisely.

**Tap-to-answer questions (optional, add between steps 4 and 5).** These let
you pick from a list and confirm changes such as archiving a food:

6. **Repeat** **2** times:
   1. **Get Dictionary Value**: key `status` in `R`.
   2. **If** *Dictionary Value* **is** `choose`:
      1. **Get Dictionary Value**: key `options` in `R`. **Choose from List** (*Prompt*: `Which one?`).
      2. **Text**: insert *Chosen Item*.
      3. **Run OpenIntake** (Text). **Set Variable** `R` = *Script Result*.
   3. **End If**.
   4. **Get Dictionary Value**: key `status` in `R`.
   5. **If** *Dictionary Value* **is** `confirm`:
      1. **Get Dictionary Value**: key `message` in `R`. **Show Alert** with it
         (keep *Show Cancel Button* on: Cancel stops here and nothing changes).
      2. **Text**: `yes`
      3. **Run OpenIntake** (Text). **Set Variable** `R` = *Script Result*.
   6. **End If**.
   
   **End Repeat**.

**Action Button:** Settings › Action Button › Shortcut › **Food**.
**Siri:** "Hey Siri, Food", then say what you ate.

**No Apple Intelligence?** Leave out step 4. Common phrases still work.

---

## 2. "Add Food Label": photo of a nutrition label

1. Shortcut settings (ⓘ): turn on **Show in Share Sheet**, *Receive* **Images**.
   Under *If there's no input*: **Ask For** › **Photos**.
2. **Extract Text from Image** with *Shortcut Input*.
3. **Ask for Input** (*Text*): prompt `Name of this food?`.
4. **Text**, exactly two lines:
   ```
   label: [Provided Input]
   [Text from Image]
   ```
   (Insert the two variables where shown; type `label: ` yourself.)
5. **Run OpenIntake** (Text). **Set Variable** `R` = *Script Result*.
6. **Get Dictionary Value** `status` in `R`. **If** it **is** `need_model`:
   1. **Get Dictionary Value** `prompt` in `R`. **Use Model** (Private Cloud
      Compute recommended), *Output* **Text**.
   2. **Text**: insert *Response*. **Run OpenIntake** (Text). **Set Variable** `R`.
   
   **End If**.
7. **Get Dictionary Value** `status` in `R`. **If** it **is** `confirm`:
   1. **Get Dictionary Value** `message` in `R`. **Show Alert** (Cancel on):
      check the numbers against the label before tapping OK.
   2. **Text**: `yes`. **Run OpenIntake** (Text). **Set Variable** `R`.
   
   **End If**.
8. **Get Dictionary Value** `message` in `R`. **Show Content** (called *Show Result* on older iOS).

Use it from Photos or the camera: Share › **Add Food Label**.

---

## 3. "Food Today": quick totals for Siri

1. **Run OpenIntake** with **Input Type: None**. With no input it answers with today's totals.
2. **Get Dictionary Value** `message` in *Script Result*. **Show Content** (called *Show Result* on older iOS).

"Hey Siri, Food Today" reads out calories, protein, carbs and fat.

Other plain-text commands you can send the same way (a **Text** action, then
Run OpenIntake): `export` (CSV + JSON to OpenIntake/exports), `region CA`,
`self test`.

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
