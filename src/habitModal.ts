import { App, Modal, Notice, Setting } from "obsidian";
import { HabitStore } from "./habitStore";
import { HabitKind, HabitMode, HabitPolarity } from "./types";
import { runAsync } from "./runAsync";
import { parseAmount, asHM } from "./habit";

import { cadenceInSentence, ruleDays, weeklyRule } from "./rrule";

/** The cadence chips: a name and its days (0 = Sunday). "Pick days" opens the day toggles. */
const CADENCE_CHIPS: [string, number[]][] = [
  ["Every day", [0, 1, 2, 3, 4, 5, 6]],
  ["Weekdays", [1, 2, 3, 4, 5]],
  ["Mon · Wed · Fri", [1, 3, 5]],
  ["Weekends", [6, 0]],
  ["Once a week", [1]],
];
const DAY_LETTERS: [number, string, string][] = [
  [1, "M", "Monday"], [2, "T", "Tuesday"], [3, "W", "Wednesday"], [4, "T", "Thursday"], [5, "F", "Friday"], [6, "S", "Saturday"], [0, "S", "Sunday"],
];

/** Create-a-habit modal. */
export class HabitModal extends Modal {
  private title = "";
  private cadence = "FREQ=DAILY";
  private kind: HabitKind = "binary";
  private polarity: HabitPolarity = "build";
  private mode: HabitMode = "robot";
  private remindAt: string | null = null;
  private pillar = "";
  private target = 1;
  private unit = "";
  private step = 1;

  constructor(app: App, private store: HabitStore, private onCreated: () => void, polarity: HabitPolarity = "build", private allowVice = true) {
    super(app);
    this.polarity = polarity;
    this.target = polarity === "avoid" ? 0 : 1;
  }

  onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass("brewin-habits-modal", "brewin-habits-window");
    contentEl.createEl("h3", { text: "New habit" });

    const titleInput = contentEl.createEl("input", { type: "text", cls: "brewin-capture-title", placeholder: "Habit name (e.g. Drink water)" });
    titleInput.addEventListener("input", () => (this.title = titleInput.value));
    window.setTimeout(() => titleInput.focus(), 0);

    let renderKind = () => {};

    // Build vs avoid decides what a "good day" means for every other setting below.
    const kinds = contentEl.createDiv({ cls: "brewin-habits-seg", attr: { role: "radiogroup", "aria-label": "Track as" } });
    const kindLine = contentEl.createDiv({ cls: "brewin-habits-seg-line" });
    const every: [HabitPolarity, string, string][] = [
      ["build", "Habit", "Something to do: ticking it keeps a streak and earns points."],
      ["avoid", "Vice", "Something to avoid: a day you don't log it is a clean day."],
      ["track", "Just track", "A record of when it happened. No streak, no points, never missed."],
    ];
    const choices = every.filter(([value]) => value !== "avoid" || this.allowVice);
    const drawKinds = () => {
      kinds.empty();
      for (const [value, name, line] of choices) {
        const on = this.polarity === value;
        const b = kinds.createEl("button", { cls: "brewin-habits-seg-btn" + (on ? " is-on" : ""), attr: { role: "radio", "aria-checked": String(on) } });
        b.setText(name);
        if (on) kindLine.setText(line);
        b.addEventListener("click", () => {
          if (this.polarity === value) return;
          this.polarity = value;
          // An avoid-target is an allowance, so 0 is the sensible default.
          this.target = value === "avoid" ? 0 : 1;
          drawKinds();
          drawCadence();
          renderKind();
        });
      }
    };

    // When: chips for the usual patterns, or the days picked one by one; said back in words.
    // Something just tracked is never due, so it has no days, streak rules, reminder or pillar.
    const cadence = contentEl.createDiv({ cls: "brewin-cadence" });
    let picking = false;
    const drawCadence = () => {
      cadence.empty();
      cadence.createDiv({ cls: "brewin-cadence-label", text: this.polarity === "avoid" ? "Which days to watch" : "When is it due?" });
      const chips = cadence.createDiv({ cls: "brewin-cadence-chips" });
      const days = ruleDays(this.cadence) ?? [];
      const same = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));
      const matched = picking ? null : CADENCE_CHIPS.find(([, d]) => same(d, days))?.[0] ?? null;
      for (const [name, d] of CADENCE_CHIPS) {
        const b = chips.createEl("button", { cls: "brewin-chip brewin-chip-mini" + (matched === name ? " is-on" : ""), text: name });
        b.setAttr("aria-pressed", String(matched === name));
        b.addEventListener("click", () => {
          picking = false;
          this.cadence = weeklyRule(d);
          drawCadence();
        });
      }
      const pick = chips.createEl("button", { cls: "brewin-chip brewin-chip-mini" + (!matched ? " is-on" : ""), text: "Pick days" });
      pick.setAttr("aria-pressed", String(!matched));
      pick.addEventListener("click", () => {
        picking = true;
        drawCadence();
      });
      if (!matched) {
        const row = cadence.createDiv({ cls: "brewin-cadence-days" });
        for (const [d, letter, name] of DAY_LETTERS) {
          const on = days.includes(d);
          const b = row.createEl("button", { cls: "brewin-day-toggle" + (on ? " is-on" : ""), text: letter });
          b.setAttr("aria-label", name);
          b.setAttr("aria-pressed", String(on));
          b.addEventListener("click", () => {
            const next = on ? days.filter((x) => x !== d) : [...days, d];
            // At least one day: taking the last away leaves it as it was.
            if (next.length) this.cadence = weeklyRule(next);
            drawCadence();
          });
        }
      }
      cadence.createDiv({ cls: "brewin-cadence-words", text: `${this.polarity === "avoid" ? "Watched" : "Due"}: ${cadenceInSentence(this.cadence)}` });
    };
    drawKinds();
    drawCadence();

    new Setting(contentEl).setName("Type").addDropdown((d) =>
      d
        .addOption("binary", "Yes / no (did it)")
        .addOption("count", "An amount (pages, glasses, minutes)")
        .setValue(this.kind)
        .onChange((v) => {
          this.kind = v as HabitKind;
          renderKind();
        })
    );

    const countSettings = contentEl.createDiv();
    const targetSetting = new Setting(countSettings);
    // A text field with a numeric keypad, not type=number — on iOS that zooms the page on focus.
    const targetInput = targetSetting.controlEl.createEl("input", { type: "text", attr: { inputmode: "decimal" } });
    targetInput.value = String(this.target);
    targetInput.addEventListener("input", () => {
      const n = parseAmount(targetInput.value);
      // A vice may allow zero; a habit's target is above it (2.5 km is fine).
      this.target = n == null ? (this.polarity === "avoid" ? 0 : 1) : this.polarity === "avoid" ? n : Math.max(0.01, n);
    });

    new Setting(countSettings).setName("Unit").setDesc("What you count: pages, glasses, minutes, ml, km…").addText((t) => t.setPlaceholder("pages").onChange((v) => (this.unit = v.trim())));
    new Setting(countSettings)
      .setName("Step per tap")
      .setDesc("What one ＋ adds. Tap the amount on the card to type it instead (23 pages, 1.5 km).")
      .addText((t) => {
        t.inputEl.inputMode = "decimal";
        t.setValue(String(this.step)).onChange((v) => {
          const n = parseAmount(v);
          this.step = n && n > 0 ? n : 1;
        });
      });

    // What most habits never need: folded, one tap away.
    const moreBox = contentEl.createEl("details", { cls: "brewin-habits-more" });
    moreBox.createEl("summary", { text: "More: how strict, a reminder, a pillar" });
    const more = moreBox.createDiv();

    // How strict the streak is. Robot is the default and how it always was.
    more.createDiv({ cls: "brewin-cadence-label brewin-mode-label", text: "How strict is the streak?" });
    const modes = more.createDiv({ cls: "brewin-habits-seg", attr: { role: "radiogroup", "aria-label": "Streak mode" } });
    const modeLine = more.createDiv({ cls: "brewin-habits-seg-line" });
    const modeChoices: [HabitMode, string, string][] = [
      ["robot", "Robot", "Every due day without fail. Any miss ends the streak."],
      ["human", "Human", "One slip a week is forgiven. Two misses in a row, or two in a week, end the streak."],
    ];
    const drawModes = () => {
      modes.empty();
      for (const [value, name, line] of modeChoices) {
        const on = this.mode === value;
        const b = modes.createEl("button", { cls: "brewin-habits-seg-btn" + (on ? " is-on" : ""), attr: { role: "radio", "aria-checked": String(on) } });
        b.setText(name);
        if (on) modeLine.setText(line);
        b.addEventListener("click", () => {
          this.mode = value;
          drawModes();
        });
      }
    };
    drawModes();

    // A reminder only makes sense for something to do; a vice is never "due".
    const remindSetting = new Setting(more)
      .setName("Reminder")
      .setDesc("A time to be reminded on a due day it isn't done yet. Leave empty for none.")
      .addText((t) => {
        t.inputEl.type = "time";
        t.inputEl.addClass("brewin-remind-input");
        t.onChange((v) => (this.remindAt = asHM(v)));
      });

    // Which Self pillar it serves: free text, with the pillars other habits already name offered.
    const used = [...new Set(this.store.getHabits().map((h) => h.pillar).filter((p): p is string => !!p))].sort();
    new Setting(more)
      .setName("Pillar")
      .setDesc("The part of yourself it builds (Body, Mindset…). Brewin Planner's Goals view groups habits by it. Optional.")
      .addText((t) => {
        t.setPlaceholder(used[0] ?? "Body");
        if (used.length) {
          const id = "brewin-pillars";
          const list = more.createEl("datalist", { attr: { id } });
          for (const p of used) list.createEl("option").value = p;
          t.inputEl.setAttr("list", id);
        }
        t.onChange((v) => (this.pillar = v.trim()));
      });

    renderKind = () => {
      const vice = this.polarity === "avoid";
      const track = this.polarity === "track";
      for (const el of [cadence, moreBox, targetSetting.settingEl]) el.toggleClass("brewin-hidden", track);
      remindSetting.settingEl.toggleClass("brewin-hidden", vice || track);
      // A binary vice still needs its allowance (usually 0), so show the target for it.
      countSettings.toggleClass("brewin-hidden", this.kind !== "count" && !vice);
      targetSetting
        .setName(vice ? "Daily allowance" : "Target")
        .setDesc(vice ? "Most you'll allow per day — 0 means abstain completely." : "Amount per day, e.g. 3000");
      targetInput.value = String(this.target);
    };
    renderKind();

    const btns = contentEl.createDiv({ cls: "brewin-capture-buttons" });
    btns.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    btns.createEl("button", { text: "Create", cls: "mod-cta" }).addEventListener("click", () => runAsync(async () => this.save()));
  }

  private async save(): Promise<void> {
    const title = this.title.trim();
    if (!title) {
      new Notice("Habit needs a name");
      return;
    }
    const vice = this.polarity === "avoid";
    const track = this.polarity === "track";
    await this.store.createHabit({
      title,
      cadence: track ? "FREQ=DAILY" : this.cadence,
      kind: this.kind,
      polarity: this.polarity,
      // Build-binary always targets 1; a vice's target is its allowance either way.
      target: this.kind === "count" || vice ? this.target : 1,
      unit: this.kind === "count" ? this.unit : "",
      step: this.kind === "count" ? this.step : 1,
      remindAt: vice || track ? null : this.remindAt,
      pillar: track ? null : this.pillar || null,
      mode: track ? "robot" : this.mode,
    });
    new Notice(track ? `Now tracking: ${title}` : `${vice ? "Vice" : "Habit"} created: ${title}`);
    this.onCreated();
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
