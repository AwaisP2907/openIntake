# Setting up the Shortcuts

**Most people don't need this page.** If the README has links for the
shortcuts, tap each one › **Add Shortcut** and you're done: the first run
installs everything else by itself. This page is for building them yourself,
or for publishing your own links (see [Sharing the shortcuts](#sharing-the-shortcuts)).

The Shortcuts app can't import shortcut files made outside it (Apple requires
them to be signed on an Apple device), so they're built once on an iPhone.
Action names are as they appear in the Shortcuts search on iOS 26 with
Scriptable 1.8.

Every shortcut uses the same **Run Script** action. Build it once, then
long-press it › **Duplicate** wherever you need another one:

- **Run Script**: tap **saved script** › **JavaScript code**. The options
  (code box, Input Type, switches) are behind the round **⌄** button on the right
  of the action. In the code box, type:
  ```
  await importModule('openintake-app').run()
  ```
  For shortcuts you'll share, use the code in
  [`scriptable/shortcut-code.js`](../scriptable/shortcut-code.js) instead: it
  installs OpenIntake by itself the first time it runs on a new phone. To copy
  it, open that file on GitHub in Safari, tap **Raw**, then select all and copy.
- **Input Type**: **Text**. Then tap **Add New Item** and pick the variable the
  step says (e.g. *Dictated Text*).
- Allow Long Running, Show When Run, Open When Run: **off**.

---

## 1. Food: press, speak, done

1. **Dictate Text**. *Stop Listening*: **After Pause**.
2. **Run Script** (item: *Dictated Text*).
3. **If** *Script Result* **begins with** `You convert`
   1. **Use Model**: **On-Device**, prompt = *Script Result*, Output **Text**, Follow Up off.
   2. **Run Script** (item: *Response*).

   **Otherwise**
   1. **Text**: *Script Result*.

   **End If**
4. **Play Sound**: the "done" chime. It plays the default sound; tap *Sound*
   to pick a file of your own. Want a buzz instead? Use **Vibrate Device**.
5. *(Optional, read the answer out loud. Skip it if you only want the card.)*
   1. **Split Text**: *If Result*, by **New Lines**.
   2. **Get Item from List**: **First Item** of *Split Text*.
   3. **Speak Text**: *Item from List*. Tap **Show More**: **Wait Until
      Finished** off, and pick a **Voice** (see "A better voice" below).
6. **Show Content**: *If Result*.

Settings › **Action Button** › **Shortcut** › **Food**.

If it asks "which one?" (or to confirm), press Food again and say the option,
"the second one", or "yes".

### A better voice

The default voice is the compact one. Better ones are free downloads:
Settings › **Accessibility** › **Read & Speak** › **Voices** › **English** ›
pick one marked **Premium** or **Enhanced** (e.g. Ava or Zoe) and tap the
download button. Then choose it in the Speak Text action's *Voice*. Only the
first line of the answer is spoken (e.g. "✓ 2 large Eggs · 143 kcal").

---

## 2. Scan Label: save a packaged food from its nutrition label

1. New shortcut, named **Scan Label**. Tap **ⓘ** at the bottom: turn on
   **Show in Share Sheet**. Set *Receive* to **Images** only, and *If there's
   no input* to **Ask For** › **Photos**.
2. **Extract Text from Image**: *Shortcut Input*.
3. **Ask for Input**: **Text**, prompt `What's it called?` (the name you'll
   say when you eat it, e.g. "Quest cookie bar").
4. **Text**: type `label: `, insert *Provided Input*, press return, insert
   *Text from Image*. (Two lines: the name, then the label.)
5. **Run Script** (item: *Text*).
6. **If** *Script Result* **begins with** `You convert`
   1. **Use Model**: **On-Device**, prompt = *Script Result*, Output **Text**, Follow Up off.
   2. **Run Script** (item: *Response*).

   **Otherwise**
   1. **Text**: *Script Result*.

   **End If**
7. **If** *If Result* **begins with** `Save`
   1. **Show Alert**: *If Result*. *Show Cancel Button* on. (Cancel = don't save.)
   2. **Text**: `yes`
   3. **Run Script** (item: *Text*).
   4. **Play Sound**.
   5. **Show Content**: *Script Result*.

   **Otherwise**
   1. **Show Content**: *If Result*.

   **End If**

Use it from Photos (Share › **Scan Label**), or run it and pick a photo. Shoot
the label straight on. You check every number before it's saved, and nothing
the label doesn't print is made up. Then just say "a Quest cookie bar" to Food.

Same kind of food as one you already have (a new protein bar)? It's saved as a
variant. "Switch to the Quest bar" makes it the default, "this time use the
old one" uses another for one entry, and past entries never change.

---

## 3. Lock Screen widget

1. Long-press the Lock Screen › **Customize** › **Lock Screen** › tap the widget row.
2. Add **Scriptable**, the **small circle** size: a ring that fills toward your
   calorie goal (set the goal in the app's Settings). Drag it to where you want it.
   The rectangular size shows calories and protein as text; the slot above the
   clock shows one line.
3. Tap the new widget: *Script* **OpenIntake**, *When Interacting* **Run Script**.
4. To keep the ring at the left or right edge, add a second **small circle**
   Scriptable widget beside it: *Script* **OpenIntake**, *Parameter* `blank`. It
   shows nothing and only takes up space. Use two or three blanks to push the ring
   further to one side.

Tapping it opens the OpenIntake screen:

- **Today**: calorie ring (and what's left of your goal), protein/carbs/fat, and
  your entries by meal. Tap an entry to change the amount, log it again, or
  delete it (deleted ones stay struck through and can be restored). ‹ › moves
  between days. Type in the box at the bottom (or tap 🎤 on the keyboard) to log
  or ask; Undo appears after each log.
- **History**: 7-day averages and every day you logged; tap one to open it.
- **Foods**: your scanned products grouped as variants (make one the
  default, archive old ones), saved meals, nicknames, and every generic food
  (search, tap, log).
- **Settings**: calorie/protein goals, accent color, generic food region, export, self test,
  debug report.

Swipe down to close it.

iOS decides when widgets refresh (OpenIntake asks every 15 minutes), so it can
lag behind what you just logged. The Food answer is always current.

---

## Things you can say to Food

| Say | What happens |
| --- | --- |
| "two eggs and a banana", "200 g chicken breast for lunch" | Logs it. |
| "had a couple eggs and some toast this morning" | Apple's model reads it, OpenIntake does the maths. |
| "a burrito, about 700 calories" | Logs an estimate (marked ~). |
| "undo" | Removes the last thing you logged. |
| "actually it was 3 eggs" | Fixes the last entry. |
| "what did I eat today" / "yesterday" | Today's list, repeats grouped. |
| "how many calories", "how much protein", "macros" | Totals. |
| "set my calorie goal to 2200", "protein goal 150" | Totals show "x / goal". |
| "when I say oats I mean rolled oats" | Adds a nickname. |
| "save that as my breakfast" | Saves what you just logged as a meal; say "my breakfast" to log it again. |
| "switch to the Quest bar", "for this one use the old bar" | Variants (see Scan Label). |
| "what protein bars do I have", "archive the old bar", "restore the old bar" | Manage variants. |
| "undo that change" | Reverts the last change to your food database. |
| "export" | CSV and JSON into Files › Scriptable › OpenIntake › exports. |
| "self test" | Checks the whole setup. |

## Sharing the shortcuts

Build each shortcut once with the code from `scriptable/shortcut-code.js`, then
share it so nobody else has to build it:

1. In Shortcuts, long-press the shortcut › **Share** › **Copy iCloud Link**.
2. Open the link in a private Safari tab to check what others will see.
3. Put the links in the README's install section.

Anyone who taps a link gets the shortcut with one tap. The first time it runs
it downloads the OpenIntake scripts into their Scriptable app, silently and in
the background. The shortcuts hold no food data or history: that stays in each
person's own Scriptable folder. If you change a shortcut later, share it again;
the old link keeps the old version.

Forks: change the address in `shortcut-code.js` and `REPO` in
`Install OpenIntake.js` to your repository before building and sharing.

## If something's wrong

Say "self test" to Food. If that doesn't help: Scriptable › OpenIntake ›
**Diagnostics** › **Share debug report**, which shows exactly what the
shortcut sent and what came back.
