# Brewin Habits

An Obsidian plugin that tracks habits and vices as notes, and pays you in points for keeping them.

## What it does

- **Habits and vices.** A habit has a target to reach; a vice has an allowance not to exceed, so a
  clean day is one at or under it. Both can be yes/no or a count with a unit and a step per tap.
- **Cadence by RRULE** — `FREQ=DAILY`, `FREQ=WEEKLY;BYDAY=MO,WE,FR` — so "due today" is a real
  question with a real answer, and a missed day is only missed if it was due.
- **Streaks and a heatmap.** For a vice the streak counts consecutive *clean* days, which is the
  number worth having. Past cells in the heatmap are clickable: tapping one back-fills that day.
- **Robot or Human mode.** Each habit picks how strict its streak is, in New habit or from its card's
  ⋯ menu. **Robot** (the default) is every due day without fail: any miss ends the streak.
  **Human** forgives one slip in any 7 days: the streak pauses on it (the day adds nothing) instead
  of ending. Two misses in a row end it (for a weekly habit too, a week apart), and so does a second
  miss within 7 days, so doing it every other day can't keep a streak alive. A forgiven slip is a
  hollow orange cell in the heatmap, isn't counted as behind in the backlog, and the weekly review
  still lists it as missed, marked forgiven. The card says whether this week's slip is spare, and
  warns when one more miss would end the streak.
- **Pausing.** A habit you've set aside can be paused from its card's ⋯ menu: it stops being due,
  can't be missed, and drops out of the backlog, but keeps its history and stays listed under
  *Paused* to resume.
- **A points economy.** Completing a due habit earns points, a perfect day (every due habit done,
  every vice within its allowance) earns a bonus, and undoing either takes back exactly what it gave
  — so the balance can dip below zero if you unmark habits whose points you've spent. A vice never
  costs points directly. Points are spent attempting to cash in a reward you define, and the attempt
  is **chance-based**: every vice over its allowance today lowers the odds, and the points are spent
  whether the attempt wins or loses. The odds and the stake are always stated before the
  confirmation.
- **Cross-plugin backlog.** Falling behind also lowers the odds: each build habit that missed a due
  day in the last week (counted once, and never for today, which is still open), plus overdue tasks
  from Brewin Planner and missed sessions from Brewin Fitness, read from sibling notes in a shared
  folder (`Accountability` by default). Without those plugins it counts your habits alone. Past a threshold a cash-in is refused outright. All of it can be switched off.
- **Said in plain words.** Each card says its cadence ("Mon, Wed, Fri · due today, Friday", "…
  · next Mon 7 Dec"). New habit asks habit or vice with a line on each, and the cadence is chips
  (Every day, Weekdays, Mon · Wed · Fri, Weekends, Once a week) or seven day toggles; no RRULE is
  typed. The Rewards box shows today's chance as a sum ("90% − 1 vice × 15 = 75%") with *How points
  work* folded under it, and the empty states say what to do first.
- **Measurable habits.** A count habit takes a typed amount (decimals kept: 6.8 g): tap the number.
- **One tap from anywhere.** Every active habit has a command ("Done: Reading", "Add 500 ml: Drink
  water", "Log a slip: Vape") for the phone's toolbar. A tap never unticks.
- **Undo.** *Undo the last habit change* takes back a check-in, a routine tick, a typed day, a pause
  or a **won** cash-in (points refunded). A lost draw can't be undone, or the chance would mean
  nothing. Changes made out of sight also show an Undo button on their notice.
- **Milestones, quietly.** At 7, 30, 100 and 365 days in a row the card shows 🏅 beside the streak,
  and a check-in that crosses one says so once. Nothing nags.
- **Heatmap.** Month names over the weeks. A tap on a past square says the day in words ("Thu 3
  Dec · 0 of 3000 ml · missed", with its note); a second tap, or Edit, opens it.
- **Reminders.** `remind_at: "20:00"` on a habit reminds you on a due day it isn't done yet. Brewin
  Planner fires them with its popup, sound and snooze, plus a ✓ Done button; without the Planner
  (or with its reminders off) this plugin shows its own notice.
- **A note on the day.** *Log a day* takes a line on how it went or why it slipped (`notes:` in the
  habit note). The weekly and monthly reviews list them as Reflections.
- **Goals and pillars.** `goal: "[[…]]"` (as projects join a goal) and `pillar:` (free text: Body,
  Mindset…) show the habit on Brewin Planner's 🎯 Goals view, under its goal and in a Pillars
  section, with its week and streak.
- **Weekly review.** A command writes a frozen summary of the week's habits into the review note.
- **The day note and the reviews.** A read-only `api.day("YYYY-MM-DD")` returns the habits due that
  day — what was logged, hit / missed / pending, a vice's slip, and the streak as it stood that day.
  `api.range(from, to)` gives each habit's due, hit, missed and slip counts over any stretch of days,
  with the streak as it stood at the end, for the weekly and monthly review notes. Both are called from
  dataviewjs.

## Routines (habit stacks)

A routine is a few habits done one after another at a set time of day: water then creatine in the
morning, reading then the journal in the evening. Its card sits at the top of the Habits pane:

- **The next habit is one big tick.** Under it, every habit of the routine in order, each with its own
  box, so one can still be ticked out of order when the morning goes differently.
- **A count habit logs the routine's amount.** Water's target may be 3000 ml a day, but the morning
  routine logs 500 ml. Without an amount a tick logs the habit's own step. A yes/no habit counts as
  done in the routine however it was ticked.
- **The routine for this time of day comes first:** the morning one before the time in *Evening
  routines from* (12:00 by default), the evening one from it. A finished routine folds to one ✓ line.
- **Passed over today:** a habit that isn't due today, a paused one or a vice, each saying so.
- **Points** settle exactly as for a tap on the habit's own card; unticking takes them back.

Also on **Brewin Planner's Today** (1.75 and later) and in a **day note** that reads `api.stacks`, and
as a command for the phone toolbar: *Tick the next habit in my routine*.

A routine is a note in the habits folder:

```yaml
---
tags: [habit-stack]
when: morning            # morning | evening | anytime
habits:                  # in order; drag them in Obsidian's properties panel to reorder
  - "[[Drink water]]"
  - "[[Creatine]]"
amounts:                 # what one tick logs for a count habit
  Drink water: 500
  Creatine: 6.8
log:                     # date → the habits ticked in this routine, written by the plugin
  2026-09-24: [Drink water, Creatine]
---
```

*＋ Routine* makes one; the ⋯ on its card edits it (name, when, habits in order with ↑ ↓, amounts)
or deletes it (the note goes to the trash; the habits and their logs stay).

## The notes it reads

A habit is a note tagged `habit` in the habits folder:

```yaml
---
tags: [habit]
cadence: "FREQ=WEEKLY;BYDAY=MO,WE,FR"
kind: count          # binary | count
polarity: build      # build (a habit) | avoid (a vice)
mode: human          # optional: human (one slip a week forgiven); absent = robot (no slips)
target: 3000         # the minimum to reach, or for a vice the most you'll allow
unit: ml
step: 250
log:                 # date → value, written by the plugin
  2026-09-24: 3000
notes:               # date → a line on that day (optional)
  2026-09-24: "late shift, still made it"
remind_at: "20:00"   # optional: a reminder on due days it isn't done yet
goal: "[[Run a half marathon]]"   # optional: the goal it serves
pillar: Body         # optional: the Self pillar it serves
active: true
---
```

The reward catalogue, the points balance and the redemption history live in one `Rewards.md` note in
the same folder, so both are readable and editable without the plugin.

## Views, commands, settings

Two views — the habits pane and the analytics heatmap — on the `flame` ribbon icon. Commands: *Open
habits*, *New habit*, *New routine (habit stack)*, *Tick the next habit in my routine*, *Undo the last
habit change*, *Open analytics heatmap*, *Insert this week's habit summary*, and one per active habit.

Settings are pages. General: 📁 *Habits and heatmap* (folder, first day of the week, heatmap weeks)
and 🔁 *Routines*. Features, each with its switch on top: 🎁 *Rewards* (points per completion,
perfect-day bonus, base chance, penalty per vice, minimum chance), 🚭 *Vices* and 🔗 *Cross-plugin
backlog* (folder, window, penalty per item, hard-block threshold). A feature switched off keeps its
notes; with Rewards off no points are written.

The API (`app.plugins.plugins["brewin-habits"].api`, version 1) also has `reminders(iso)`,
`checkIn(path)` and `links(iso)` since 1.10.0, which Brewin Planner uses; `range` gained `notes`.

The plugin writes `Habits Backlog.md` in the accountability folder: `habits_behind` (the backlog
figure above, which Brewin Planner's digest reports), plus `due_unmet_count` and `backlog_days` for
information.

## Vault access

Habits reads only the notes in its habits folder (and the shared backlog folder), by walking those
folders; it never lists the rest of the vault.

## Installing

In Obsidian, open *Settings → Community plugins → Browse* and search for **Brewin Habits**. Until it
is listed there, install it from this repository with [BRAT](https://github.com/TfTHacker/obsidian42-brat),
or copy `main.js`, `manifest.json` and `styles.css` from the latest release into
`<vault>/.obsidian/plugins/brewin-habits/` and enable it.

## Building

```bash
npm install
npm run dev      # watch
npm run build    # type-check, then bundle
npm test
```

The habit model, RRULE handling, analytics, backlog and reward arithmetic are pure modules with no
Obsidian imports; the stores, views and modals are not unit-tested.

Every write is a read-modify-write of the note's own frontmatter inside one `processFrontMatter`
call, and the stores serve what they just wrote until Obsidian's metadata cache catches up. Reading
back through the cache straight after a write sees the old value, which is how 1.3.0 never awarded
points and dropped quick repeat taps.

## Caveats

Every folder is a setting; habits default to `Habits/`. The reward odds
are deliberately punitive — that was the point. No support is promised.

MIT licensed.
