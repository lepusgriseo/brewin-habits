import { App, Modal, Notice, setIcon, Setting } from "obsidian";
import { moreBtn } from "./bar";
import type BrewinHabitsPlugin from "./main";
import { isTracked, isVice } from "./habit";
import { HabitStack, habitName, isHabitNamed, STACK_WHEN, stepAmount, StackWhen, WHEN_LABEL } from "./stack";
import { ConfirmModal } from "./confirmModal";
import { runAsync } from "./runAsync";
import type { Habit } from "./types";

/**
 * Make or edit a routine: its name, when it's done, and its habits in order — moved with ↑ and ↓ —
 * with what one tick logs for each count habit (500 ml of water, say, though the day's target is 3000).
 */
export class StackModal extends Modal {
  private title: string;
  private when: StackWhen;
  private names: string[];
  private amounts: Record<string, number>;

  constructor(app: App, private plugin: BrewinHabitsPlugin, private stack: HabitStack | null, private onDone: () => void) {
    super(app);
    this.title = stack?.title ?? "";
    this.when = stack?.when ?? (new Date().getHours() < 12 ? "morning" : "evening");
    this.names = [...(stack?.habits ?? [])];
    this.amounts = { ...(stack?.amounts ?? {}) };
  }

  private habits(): Habit[] {
    return this.plugin.habits.getHabits().filter((h) => !isVice(h));
  }

  onOpen(): void {
    const { contentEl } = this;
    this.modalEl.addClass("brewin-habits-modal", "brewin-stack-modal", "brewin-habits-window");
    contentEl.createEl("h3", { text: this.stack ? "Edit routine" : "New routine" });

    const titleInput = contentEl.createEl("input", { type: "text", cls: "brewin-capture-title", placeholder: "Routine name (e.g. Morning routine)" });
    titleInput.value = this.title;
    titleInput.addEventListener("input", () => (this.title = titleInput.value));
    if (!this.stack) window.setTimeout(() => titleInput.focus(), 0);

    new Setting(contentEl)
      .setName("When")
      .setDesc("The routine for this time of day comes first on its card.")
      .addDropdown((d) => {
        for (const w of STACK_WHEN) d.addOption(w, WHEN_LABEL[w]);
        d.setValue(this.when).onChange((v) => (this.when = v as StackWhen));
      });

    contentEl.createDiv({ cls: "brewin-stack-modal-label", text: "Habits, in order" });
    const list = contentEl.createDiv({ cls: "brewin-stack-modal-list" });
    const adder = contentEl.createDiv({ cls: "brewin-stack-modal-add" });
    const draw = () => {
      list.empty();
      adder.empty();
      const habits = this.habits();
      if (!this.names.length) list.createDiv({ cls: "brewin-empty-small", text: "No habits yet: add the first one below." });
      this.names.forEach((name, i) => {
        const habit = habits.find((h) => isHabitNamed(h, name)) ?? null;
        const row = list.createDiv({ cls: "brewin-stack-modal-row" });
        row.createSpan({ cls: "brewin-stack-modal-n", text: `${i + 1}` });
        row.createSpan({ cls: "brewin-stack-modal-name", text: habit?.title ?? `${name} (not found)` });
        if (habit?.kind === "count") {
          const input = row.createEl("input", { type: "text", cls: "brewin-stack-amount brewin-stack-modal-input", attr: { inputmode: "decimal" } });
          input.value = String(this.amounts[name] ?? stepAmount({ ...emptyStack(), amounts: this.amounts }, habit));
          input.setAttr("aria-label", `How much one tick logs for ${habit.title}`);
          input.addEventListener("input", () => {
            const n = Number(input.value.replace(",", "."));
            if (Number.isFinite(n) && n > 0) this.amounts[name] = n;
          });
          if (habit.unit) row.createSpan({ cls: "brewin-stack-modal-unit", text: habit.unit });
        }
        const move = (to: number) => {
          [this.names[i], this.names[to]] = [this.names[to], this.names[i]];
          draw();
        };
        const up = row.createEl("button", { cls: "clickable-icon brewin-icon-btn" });
        setIcon(up, "arrow-up");
        up.setAttr("aria-label", `Move ${habit?.title ?? name} up`);
        up.disabled = i === 0;
        up.addEventListener("click", () => move(i - 1));
        const down = row.createEl("button", { cls: "clickable-icon brewin-icon-btn" });
        setIcon(down, "arrow-down");
        down.setAttr("aria-label", `Move ${habit?.title ?? name} down`);
        down.disabled = i === this.names.length - 1;
        down.addEventListener("click", () => move(i + 1));
        const del = row.createEl("button", { cls: "clickable-icon brewin-icon-btn" });
        setIcon(del, "x");
        del.setAttr("aria-label", `Take ${habit?.title ?? name} out of the routine`);
        del.addEventListener("click", () => {
          this.names.splice(i, 1);
          delete this.amounts[name];
          draw();
        });
      });
      const left = habits.filter((h) => h.active && !isTracked(h) && !this.names.some((n) => isHabitNamed(h, n)));
      if (!left.length) return;
      const pick = adder.createEl("select", { cls: "dropdown brewin-stack-modal-pick" });
      pick.setAttr("aria-label", "Add a habit to the routine");
      pick.createEl("option", { text: "Add a habit…", value: "" });
      for (const h of left) pick.createEl("option", { text: h.title, value: habitName(h) });
      pick.addEventListener("change", () => {
        if (!pick.value) return;
        this.names.push(pick.value);
        draw();
      });
    };
    draw();

    const btns = contentEl.createDiv({ cls: "brewin-capture-buttons" });
    if (this.stack) {
      const stack = this.stack;
      const remove = () => {
        new ConfirmModal(this.app, {
          title: `Delete ${stack.title}?`,
          body: "The routine's note goes to the trash. The habits in it, and everything logged on them, stay as they are.",
          cta: "Delete",
          onConfirm: () => runAsync(async () => {
            await this.plugin.stacks.remove(stack);
            this.onDone();
            this.close();
          }),
        }).open();
      };
      moreBtn(btns, "More for this routine", () => [{ title: "Delete routine…", icon: "trash", run: remove }], "brewin-habits-foot-more").removeClass("clickable-icon");
    }
    btns.createEl("button", { text: "Cancel" }).addEventListener("click", () => this.close());
    btns.createEl("button", { text: this.stack ? "Save" : "Create", cls: "mod-cta" }).addEventListener("click", () => runAsync(async () => this.save()));
  }

  private async save(): Promise<void> {
    const title = this.title.trim();
    if (!title) {
      new Notice("The routine needs a name.");
      return;
    }
    if (!this.names.length) {
      new Notice("Add a habit to the routine first.");
      return;
    }
    const fields = { title, when: this.when, habits: this.names, amounts: this.amounts };
    if (this.stack) await this.plugin.stacks.update(this.stack, fields);
    else await this.plugin.stacks.create(fields);
    new Notice(this.stack ? `${title} saved.` : `Routine created: ${title}`);
    this.onDone();
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

function emptyStack(): HabitStack {
  return { path: "", title: "", when: "anytime", habits: [], amounts: {}, log: {}, active: true };
}
