import { App, Modal } from "obsidian";
import { isTracked, isVice, parseAmount, shortDay, valueOn } from "./habit";
import { todayISO } from "./dates";
import { Habit } from "./types";
import { runAsync } from "./runAsync";

/**
 * Back-fill one day for a habit — pick a date from the calendar, set the value, save. Used for
 * days you did (or slipped on) something and forgot to record it at the time. Today's value is
 * better handled by the card's own control; this exists for *past* days.
 */
export class LogDayModal extends Modal {
  private date: string;
  private value: number;
  private note = "";

  constructor(
    app: App,
    private habit: Habit,
    startDate: string,
    private onSave: (dateISO: string, value: number, note: string) => void | Promise<void>
  ) {
    super(app);
    const today = todayISO();
    this.date = !startDate || startDate > today ? today : startDate;
    this.value = valueOn(habit, this.date);
    this.note = habit.notes?.[this.date] ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass("brewin-habits-modal", "brewin-habits-window");
    const vice = isVice(this.habit);
    const tracked = isTracked(this.habit);
    const today = this.date === todayISO() && this.habit.kind === "count";
    contentEl.createEl("h3", { text: today ? `${this.habit.title}: how much today` : `${this.habit.title}: log a day` });
    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: today
        ? "Type today's total: it replaces what's logged. Pick another date to fill in a past day."
        : tracked
          ? "Record a day it happened."
          : vice
          ? "Record a day you slipped and forgot to log at the time."
          : "Record a day you did this and forgot to tick it at the time.",
    });

    const dateRow = contentEl.createDiv({ cls: "brewin-logday-row" });
    dateRow.createEl("label", { text: "Date" });
    const dateInput = dateRow.createEl("input", { type: "date" });
    dateInput.value = this.date;
    dateInput.max = todayISO();
    if (this.habit.created && !tracked) dateInput.min = this.habit.created;

    const valRow = contentEl.createDiv({ cls: "brewin-logday-row" });
    const note = contentEl.createDiv({ cls: "brewin-logday-note setting-item-description" });
    // A line on the day: kept with the habit and listed under Reflections in the weekly review.
    const noteInput = contentEl.createEl("textarea", {
      cls: "brewin-logday-text",
      attr: { rows: "2", placeholder: tracked ? "Anything worth remembering (optional)" : vice ? "What led to it? (optional)" : "How it went, or why it slipped (optional)", "aria-label": "Note on the day" },
    });
    noteInput.value = this.note;
    noteInput.addEventListener("input", () => (this.note = noteInput.value));

    const renderValue = () => {
      valRow.empty();
      if (this.habit.kind === "binary") {
        const id = "brewin-logday-cb";
        const cb = valRow.createEl("input", { type: "checkbox", attr: { id } });
        cb.checked = this.value > 0;
        cb.addEventListener("change", () => (this.value = cb.checked ? 1 : 0));
        valRow.createEl("label", { text: tracked ? "It happened that day" : vice ? "Slipped that day" : "Did it that day", attr: { for: id } });
      } else {
        valRow.createEl("label", { text: "Amount" });
        // A text field with a numeric keypad, not type=number — on iOS that zooms the page on focus.
        const num = valRow.createEl("input", { type: "text", attr: { inputmode: "decimal" } });
        num.value = String(this.value || 0);
        num.addEventListener("input", () => (this.value = parseAmount(num.value) ?? 0));
        if (this.date === todayISO()) window.setTimeout(() => num.select(), 0);
        if (this.habit.unit) valRow.createSpan({ cls: "brewin-logday-unit", text: this.habit.unit });
      }
    };

    const renderNote = () => {
      note.empty();
      if (!tracked && this.habit.created && this.date < this.habit.created) {
        note.setText(`Note: this is before the habit's start date (${shortDay(this.habit.created)}), so it won't count toward streaks.`);
      }
    };

    dateInput.addEventListener("change", () => {
      this.date = dateInput.value || this.date;
      this.value = valueOn(this.habit, this.date);
      this.note = this.habit.notes?.[this.date] ?? "";
      noteInput.value = this.note;
      renderValue();
      renderNote();
    });

    renderValue();
    renderNote();

    const btns = contentEl.createDiv({ cls: "brewin-capture-buttons" });
    btns.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    btns.createEl("button", { text: "Save", cls: "mod-cta" }).addEventListener("click", () => runAsync(async () => {
      await this.onSave(this.date, this.value, this.note);
      this.close();
    }));
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
