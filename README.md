# Brewin Habits

Track habits and vices in Obsidian, and earn points for keeping them. Every habit is a note, so your
history stays yours and readable.

---

## At a glance

**Track**
- [**Habits and vices**](#habits-and-vices): a target to reach, or a limit not to pass.
- [**Just track**](#just-track): a record of when something happened, with nothing to keep up.
- [**Done today**](#done-today): finished habits fold away, and still take more.
- [**Streaks and a heatmap**](#streaks-and-the-heatmap), strict or forgiving.
- [**Routines**](#routines): a few habits done in order, with the next one as a big tick.
- [**Reminders**](#reminders) on days a habit isn't done yet.
- [**Undo**](#undo) and one-tap commands for a phone's toolbar.

**Stay honest**
- [**Points and rewards**](#points-and-rewards): spend points on a chance at a reward you chose.
- [**Backlog**](#backlog): falling behind lowers your odds.

**Look back**
- [**Reviews, goals and pillars**](#reviews-goals-and-pillars): what each habit is for, and how the week went.

## Installing

In Obsidian, go to *Settings → Community plugins → Browse*, search for **Brewin Habits**, then install
and enable it.

To install by hand, copy `main.js`, `manifest.json` and `styles.css` from the latest release into
`<vault>/.obsidian/plugins/brewin-habits/`.

## Getting started

1. Open it from the flame icon in the ribbon.
2. Press **＋**, choose habit, vice or just track, and pick the days.
3. Tick it off each day it's due.
4. Add a reward to save for, or switch rewards off in the settings.

---

## Features in more detail

Each section says what the feature is for. Open **More** for the details.

### Habits and vices

A **habit** has a target to reach. A **vice** has an allowance, and a day at or under it is clean.
Either can be yes/no or a count, such as 3000 ml of water.

<details><summary>More</summary>

- Pick the days with buttons (every day, weekdays, weekends, once a week…) or day by day. Only days it's
  due can be missed.
- **Counts:** set a unit and a step per tap, or tap the number to type an amount. Decimals are kept.
- **Pause** a habit from its ⋯ menu. It stops being due and keeps its history.
- **One tap from anywhere:** every active habit has its own command, such as *Done: Reading*. A tap never
  unticks.

</details>

### Just track

For things you only want to know the *when* of, such as headaches or haircuts. The card says when it
last happened and how often, with one button to log it.

<details><summary>More</summary>

- It's never due, so it can't be missed and has no streak. It earns no points and doesn't affect perfect
  days, your odds, the backlog or the reviews.
- It has its own **Tracking** section, with the same heatmap, past days and notes on a day.
- Pick **Just track** when you make one, or switch a habit or vice over from its ⋯ menu, and back again.
  What's logged is kept either way, and points already earned stay.

</details>

### Done today

Once a habit's day is met it leaves **Due today** for **Done today**, folded to one line at the
bottom, so the list shows only what's left.

<details><summary>More</summary>

- A yes/no habit moves when ticked; a count moves when it reaches its target.
- Open the section and the rows work as they do above: add more to a count, or take a tick back. A
  habit back under its target returns to Due today.
- A habit done on a day it isn't due moves there too. Vices stay put: a clean day has no "done".
- Each day starts fresh. Nothing is written to your notes; it's only how the view sorts.
- Whether the section is open is remembered on each device. Switch it off in **Settings → Features**.

</details>

### Streaks and the heatmap

Each habit shows its streak and its last seven days as a line of squares. Tap the line for the weeks
behind it, or open them all from **⋯** at the top. On a desktop they start open. For a vice, the streak counts clean days in a row.

<details><summary>More</summary>

- **Robot** (the default): any miss ends the streak.
- **Human:** one slip in any 7 days is forgiven. The streak pauses on it instead of ending. Two misses in
  a row, or a second within 7 days, end it. The habit says whether this week's slip is spare.
- **Heatmap:** tap a past day to see it in words, and again (or *Edit*) to change it. A forgiven slip is a
  hollow orange cell.
- A medal marks 7, 30, 100 and 365 days in a row.

</details>

### Routines

A routine is a few habits done one after another, such as water then vitamins in the morning. It sits at
the top with the next habit as one big tick.

<details><summary>More</summary>

- **⋯ → New routine** makes one. Its ⋯ edits the name, time of day, order and amounts, or deletes it. The
  habits stay.
- A routine can log its own amount: 500 ml in the morning towards 3000 ml a day.
- Morning routines come first until 12:00 (a setting), then evening ones. A finished one folds to a line.
- A habit that isn't due, is paused, is a vice or is just tracked is skipped, and says why.
- Any habit in it can be ticked out of order.
- Routines also show on [Brewin Planner](https://github.com/lepusgriseo/brewin-tasks)'s Today.

</details>

### Reminders

Set a time on a habit and you're reminded on due days it isn't done yet.

<details><summary>More</summary>

With Brewin Planner, reminders come through its popup with sound, snooze and **✓ Done**. Without it, this
plugin shows its own notice.

</details>

### Undo

*Undo the last habit change* takes back a check-in, a routine tick, an edited day, a pause or a won
cash-in. A lost draw can't be undone.

### Points and rewards

Doing a due habit earns points, and a perfect day earns a bonus. Spend them on a **chance** at a reward
you've defined. The points go whether you win or lose.

<details><summary>More</summary>

- A perfect day is every due habit done and every vice within its allowance.
- Each vice over its allowance today lowers the odds. Vices never cost points directly.
- The odds and the cost are always shown before you confirm: *90% − 1 vice × 15 = 75%*.
- Unticking a habit takes its points back, so the balance can go below zero.

</details>

### Backlog

Missed habits from the last week lower your odds too, along with overdue tasks from Brewin Planner and
missed workouts from [Brewin Fitness](https://github.com/lepusgriseo/brewin-fitness). Past a limit, cashing
in is refused.

<details><summary>More</summary>

- A habit counts once however many days it missed. Today never counts, and nor do forgiven slips.
- The three plugins share their figures through notes in one folder (`Accountability` by default). Set
  the same folder in each.
- This plugin writes `Habits Backlog.md` there, with `habits_behind`, `due_unmet_count` and
  `backlog_days`.
- On its own, it counts your habits only. It can be switched off.

</details>

### Reviews, goals and pillars

A command writes a summary of the week into your review note.

<details><summary>More</summary>

- **Log a day** can take a line on how it went or why it slipped.
- A habit can serve a **goal** or a **pillar** of your life, and shows under it in Brewin Planner's Goals.

</details>

---

## Settings

- **Habits and heatmap:** the folder, the first day of the week, weeks shown on a card.
- **Routines:** when the evening ones come first.
- **Features**, each with a switch: Done today, rewards (points, bonus, odds), vices, and the
  cross-plugin backlog (folder, penalty, limit). Switching one off keeps its notes.

---

## Reference

### What's in a habit note

A habit is a note tagged `habit` in the habits folder (`Habits/` by default).

<details><summary>More</summary>

```yaml
---
tags: [habit]
cadence: "FREQ=WEEKLY;BYDAY=MO,WE,FR"
kind: count          # binary | count
polarity: build      # build (a habit) | avoid (a vice) | track (just a record)
mode: human          # optional; leave out for robot
target: 3000         # the least to reach, or the most allowed for a vice
unit: ml
step: 250
log:                 # written by the plugin
  2026-09-24: 3000
notes:               # optional: a line on a day
  2026-09-24: "late shift, still made it"
remind_at: "20:00"   # optional
goal: "[[Run a half marathon]]"   # optional
pillar: Body         # optional
active: true
---
```

Rewards, the points balance and past cash-ins are in `Rewards.md` in the same folder.

</details>

### What's in a routine note

<details><summary>More</summary>

```yaml
---
tags: [habit-stack]
when: morning            # morning | evening | anytime
habits:                  # in order
  - "[[Drink water]]"
  - "[[Vitamins]]"
amounts:                 # what one tick logs; otherwise the habit's step
  Drink water: 500
log:                     # written by the plugin
  2026-09-24: [Drink water, Vitamins]
---
```

</details>

### Commands

Open habits · New habit · New routine (habit stack) · Tick the next habit in my routine · Undo the last
habit change · Open analytics heatmap · Insert this week's habit summary · one per active habit

### For other plugins and your notes

<details><summary>More</summary>

`app.plugins.plugins["brewin-habits"].api`:

| Call | Gives |
| --- | --- |
| `day("YYYY-MM-DD")` | the habits due that day, hit / missed / pending, slips, and the streak as it stood |
| `range(from, to)` | each habit's due, hit, missed and slip counts, its notes, and the streak at the end |
| `stacks(iso)` | the day's routines |
| `reminders(iso)` | habits with a reminder time that aren't done yet |
| `links(iso)` | habits that serve a goal or a pillar, with their last 7 days |
| `checkIn(path)`, `tick(path, key)`, `tickNext(path)` | **write**: check a habit in, tick or untick a routine's habit, tick its next one |

</details>

### Network use

None.

### Vault access

It reads and writes only its habits folder and the shared backlog folder. The weekly summary is written
into the note you run it in.

### Building

```bash
npm install
npm run dev      # rebuild on every change
npm run build    # type-check, then bundle
npm test
```

MIT licensed.
