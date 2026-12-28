import { App, PluginSettingTab, SettingDefinitionItem, SettingDefinitionPage } from "obsidian";
import { Defs, group, grouped, Heading, note, settingRow } from "./settingDefs";
import type BrewinHabitsPlugin from "./main";

export interface BrewinHabitsSettings {
  habitsFolder: string;
  /** 0 = Sunday, 1 = Monday. */
  firstDayOfWeek: number;
  /** Weeks shown in the habit heatmap. */
  heatmapWeeks: number;
  /** "HH:MM": before it the morning routine comes first, from it the evening one. */
  eveningFrom: string;

  // ── Habit rewards ──────────────────────────────────────────────────────────
  /** Points earned when a due habit transitions from unsatisfied to satisfied. */
  pointsPerCompletion: number;
  /** Extra points when EVERY habit due today is satisfied. */
  perfectDayBonus: number;
  /** Cash-in success chance (%) with no vices slipped today. */
  rewardBaseChance: number;
  /** Percentage points the chance drops per distinct vice slipped today. */
  rewardChancePenaltyPerVice: number;
  /** The chance never drops below this, however many vices slip. */
  rewardMinChance: number;

  // ── Cross-plugin backlog ───────────────────────────────────────────────────
  /** Where the shared backlog notes (this plugin's own + the sibling Brewin plugins') live. */
  accountabilityFolder: string;
  /** Trailing days considered when counting missed habit due-days for the backlog penalty. */
  backlogWindowDays: number;
  /** Percentage points the cash-in chance drops per backlog item (unmet/missed habits, plus
   *  whatever Brewin Planner/Fitness report) — smaller than the per-vice penalty since backlog
   *  items can be numerous. */
  rewardChancePenaltyPerBacklogItem: number;
  /** Cash-in is refused outright once backlog reaches this many items. 0 disables the hard block. */
  rewardBacklogBlockThreshold: number;
  /** Escape hatch back to today's vice-only chance behaviour. */
  crossPluginBacklogEnabled: boolean;

  // ── Feature switches ───────────────────────────────────────────────────────
  /** Points, the Rewards box and cashing in. Off: no points are written. */
  rewardsOn: boolean;
  /** Vices: their cards, the Vice choice and their commands. Off keeps the vice notes. */
  vicesOn: boolean;
  /** Habits whose day is met move to a folded ✅ Done today section. Off: they stay in place. */
  doneSectionOn: boolean;
}

export const DEFAULT_SETTINGS: BrewinHabitsSettings = {
  habitsFolder: "Habits",
  firstDayOfWeek: 1,
  heatmapWeeks: 16,
  eveningFrom: "12:00",
  pointsPerCompletion: 5,
  perfectDayBonus: 20,
  rewardBaseChance: 90,
  rewardChancePenaltyPerVice: 15,
  rewardMinChance: 10,
  accountabilityFolder: "Accountability",
  backlogWindowDays: 7,
  rewardChancePenaltyPerBacklogItem: 5,
  rewardBacklogBlockThreshold: 10,
  crossPluginBacklogEnabled: true,
  rewardsOn: true,
  vicesOn: true,
  doneSectionOn: true,
};

export class BrewinHabitsSettingTab extends PluginSettingTab {
  constructor(app: App, private plugin: BrewinHabitsPlugin) {
    super(app, plugin);
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    // Rows are written in order, each into the page named by the last at(); the pages are put
    // together at the end, as Brewin Planner and Fitness do.
    const pages = new Map<string, Defs>();
    let defs: Defs = [];
    const at = (key: string) => {
      defs = [];
      pages.set(key, defs);
    };
    at("general");

    // Whole-number setting clamped to [min, max]; anything else falls back to the default.
    const rewardNum = (
      name: string,
      desc: string,
      key: keyof BrewinHabitsSettings,
      min: number,
      max: number,
      dflt: number
    ) =>
      defs.push(
        settingRow(name, desc, (s) =>
          s.addText((t) =>
            t.setValue(String(this.plugin.settings[key])).onChange(async (v) => {
              const n = Number(v);
              (this.plugin.settings[key] as unknown as number) = Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : dflt;
              await this.plugin.saveSettings();
            })
          )
        )
      );

    defs.push(settingRow("Habits folder", "Where habit notes (and the Rewards note) live.", (s) => s.addText((t) =>
        t.setValue(this.plugin.settings.habitsFolder).onChange(async (v) => {
          this.plugin.settings.habitsFolder = v.trim();
          await this.plugin.saveSettings();
        })
      )));

    defs.push(settingRow("First day of week", "Used by the heatmap grid alignment.", (s) => s.addDropdown((d) =>
        d
          .addOption("1", "Monday")
          .addOption("0", "Sunday")
          .setValue(String(this.plugin.settings.firstDayOfWeek))
          .onChange(async (v) => {
            this.plugin.settings.firstDayOfWeek = Number(v);
            await this.plugin.saveSettings();
          })
      )));

    rewardNum("Heatmap weeks", "How many weeks each habit card's heatmap shows (4–53).", "heatmapWeeks", 4, 53, 16);

    at("routines");
    defs.push(note("A routine (a habit stack) is a few habits done one after another, ticked off in order from one card at " +
        "the top of the Habits pane, on Brewin Planner's Today and in the day note. Make one with ＋ Routine."));
    defs.push(settingRow("Evening routines from", "Before this time (24-hour, e.g. 12:00) the morning routine comes first; from it, the evening one.", (s) => s.addText((t) =>
        t.setValue(this.plugin.settings.eveningFrom).onChange(async (v) => {
          if (!/^\d{1,2}:\d{2}$/.test(v.trim())) return;
          this.plugin.settings.eveningFrom = v.trim();
          await this.plugin.saveSettings();
        })
      )));

    at("rewards");
    defs.push(note("Points build up as habits are completed and spend on cashing in a reward you define " +
        "from the Habits pane. A vice never docks points directly — going over its allowance " +
        "lowers the chance a cash-in succeeds and spoils that day's perfect-day bonus, and that " +
        "cost is real: points are spent on the attempt whether it wins or loses. Undoing a " +
        "completion takes back exactly what it gave, so the balance can dip below zero if you " +
        "unmark habits whose points you've already spent."));


    rewardNum(
      "Points per habit completion",
      "Awarded when a due habit (not a vice) goes from unsatisfied to satisfied; taken back if you undo it.",
      "pointsPerCompletion",
      0,
      1000,
      5
    );
    rewardNum(
      "Perfect-day bonus",
      "Extra points when every habit due today is satisfied — build habits done, vices clean.",
      "perfectDayBonus",
      0,
      1000,
      20
    );
    rewardNum("Base cash-in chance (%)", "Success chance for a cash-in attempt with no vices slipped today.", "rewardBaseChance", 1, 100, 90);
    rewardNum(
      "Chance penalty per vice (%)",
      "How many percentage points the chance drops for each distinct vice over its allowance today.",
      "rewardChancePenaltyPerVice",
      0,
      100,
      15
    );
    rewardNum("Minimum chance (%)", "The chance never drops below this, no matter how many vices slip.", "rewardMinChance", 1, 100, 10);

    at("backlog");
    defs.push(note("Falling behind also docks the cash-in chance: each build habit that missed a due day " +
        "in the window (counted once, however many days it missed — today never counts, it's " +
        "still open), plus whatever Brewin Planner (overdue/slipped tasks) and Brewin Fitness " +
        "(missed sessions) report via their own shared backlog notes. Pause a habit you've set " +
        "aside so it stops counting."));

    defs.push(settingRow("Accountability folder", "Where the shared backlog notes (this plugin's own + the sibling plugins') live.", (s) => s.addText((t) =>
        t.setValue(this.plugin.settings.accountabilityFolder).onChange(async (v) => {
          this.plugin.settings.accountabilityFolder = v.trim();
          await this.plugin.saveSettings();
        })
      )));

    rewardNum(
      "Backlog window (days)",
      "How many trailing days a build habit can have missed a due day in and still count as behind.",
      "backlogWindowDays",
      1,
      90,
      7
    );
    rewardNum(
      "Chance penalty per backlog item (%)",
      "How many percentage points the chance drops per backlog item — kept smaller than the " +
        "vice penalty since there can be several at once.",
      "rewardChancePenaltyPerBacklogItem",
      0,
      100,
      5
    );
    rewardNum(
      "Hard-block threshold",
      "Cash-in is refused outright once backlog reaches this many items. 0 disables the block.",
      "rewardBacklogBlockThreshold",
      0,
      1000,
      10
    );
    at("vices");
    defs.push(note("A vice is tracked the other way round from a habit: a day you don't log it is a clean day, " +
        "and its streak counts clean days. Going over its allowance lowers the reward chance and spoils a perfect day."));

    return this.pages(pages);
  }

  /**
   * General pages, then one per feature with its switch on top and the rest shown only while it's on.
   * A feature switched off keeps its notes and settings; only its card, commands and buttons go.
   */
  private pages(pages: Map<string, Defs>): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    const take = (key: string) => pages.get(key) ?? [];
    const page = (name: string, desc: string, items: Defs, displayValue?: () => string): SettingDefinitionPage => ({
      type: "page",
      name,
      desc,
      ...(displayValue ? { displayValue } : {}),
      items: grouped(items),
    });
    const onlyWhen = (items: Defs, on: () => boolean): Defs => items.map((d) => (d instanceof Heading ? d : { ...d, visible: on }));
    type Switch = "rewardsOn" | "vicesOn" | "crossPluginBacklogEnabled" | "doneSectionOn";
    const feature = (key: Switch, title: string, desc: string, switchName: string, switchDesc: string, pageKey: string) => {
      const on = () => s[key];
      const sw = settingRow(switchName, switchDesc, (row) => row.addToggle((t) =>
        t.setValue(s[key]).onChange(async (v) => {
          s[key] = v;
          await this.plugin.saveSettings();
          this.plugin.syncHabitCommands();
          this.plugin.refreshViews();
          this.update();
        })
      ));
      return page(title, desc, [sw, ...onlyWhen(take(pageKey), on)], () => (on() ? "On" : "Off"));
    };
    const general = [
      page("📁 Habits and heatmap", "Where habit notes live, the first day of the week, how many weeks a card shows.", take("general")),
      page("🔁 Routines", "Habit stacks done in order, and when the evening ones come first.", take("routines")),
    ];
    const features = [
      feature("doneSectionOn", "✅ Done today", "Finished habits move out of Due today into their own folded section.", "Done today", "A habit whose day is met moves to ✅ Done today, where a count can still take more and a tick can be taken back. Off, done habits stay where they are.", "done"),
      feature("rewardsOn", "🎁 Rewards", "Points for habits, spent on a chance at a reward.", "Rewards", "The Rewards box, points and cashing in. Off, no points are written; the Rewards note is kept.", "rewards"),
      feature("vicesOn", "🚭 Vices", "Things to cut down, where a day left alone is a clean day.", "Vices", "Vice cards, the Vice choice in New habit and their commands. Off, the vice notes are kept.", "vices"),
      feature("crossPluginBacklogEnabled", "🔗 Cross-plugin backlog", "Missed habits, overdue tasks and missed workouts lower the reward chance.", "Cross-plugin backlog", "Off, the reward chance counts vices only.", "backlog"),
    ];
    return [group("General", general), group("Features", features)];
  }
}
