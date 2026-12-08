import type { ChecklistDefinition, ChecklistQuestion } from "@/lib/custom-checklists";
import { newJournalQuestion, newJournalSection, setJournalNorm, setQuickAction, type OwnJournalForm } from "@/lib/own-journals";

/**
 * Ready journals of the wizard: the three logs every kitchen keeps. The structure is fixed here,
 * the words come from the dictionary of the person's language (`ownJournals.presets.<key>.*`),
 * so a journal is created in the language the person works in.
 */
export const OWN_JOURNAL_PRESETS = ["fridge", "cleaning", "receiving"] as const;
export type OwnJournalPresetKey = (typeof OWN_JOURNAL_PRESETS)[number];

export type OwnJournalPreset = { title: string; form: OwnJournalForm; frequency: string; definition: ChecklistDefinition };

/** Words a preset asks for, besides `title`, `frequency` and `section`. */
export const OWN_JOURNAL_PRESET_WORDS: Record<OwnJournalPresetKey, readonly string[]> = {
  fridge: ["unit", "temp", "door"],
  cleaning: ["floors", "surfaces", "sinks", "waste"],
  receiving: ["supplier", "product", "temp", "package", "shelfLife", "documents", "decision", "accepted", "returned"],
};

export function ownJournalPreset(key: OwnJournalPresetKey, uid: () => string, word: (name: string) => string): OwnJournalPreset {
  const text = (name: string): ChecklistQuestion => ({ ...newJournalQuestion("text", uid(), word(name)), required: true });
  const yesNo = (name: string): ChecklistQuestion => newJournalQuestion("yes_no", uid(), word(name));
  const degrees = (name: string, required: boolean): ChecklistQuestion => ({ ...newJournalQuestion("number", uid(), word(name)), required, unit: "°C", min: -50, max: 50 });
  const sheet = (form: OwnJournalForm, questions: ChecklistQuestion[]): OwnJournalPreset => ({
    title: word("title"),
    form,
    frequency: word("frequency"),
    definition: { description: "", sections: [newJournalSection(uid(), uid(), word("section"), questions)] },
  });

  if (key === "fridge") {
    // The norm of a chilled chamber, +2…+6 °C; outside it the person writes what was done.
    const plain = degrees("temp", true);
    const withNorm = { ...plain, ...setJournalNorm(plain, 2, 6) };
    const temperature: ChecklistQuestion = { ...withNorm, logic: setQuickAction(withNorm, "comment", true, uid) };
    return sheet("rows", [text("unit"), temperature, yesNo("door")]);
  }
  if (key === "cleaning") {
    return sheet("days", [yesNo("floors"), yesNo("surfaces"), yesNo("sinks"), yesNo("waste")]);
  }
  const decision: ChecklistQuestion = {
    ...newJournalQuestion("choice", uid(), word("decision")),
    options: [
      { value: "accepted", label: word("accepted"), score: 1 },
      { value: "returned", label: word("returned"), score: 0, violation: true },
    ],
  };
  return sheet("rows", [text("supplier"), text("product"), degrees("temp", false), yesNo("package"), yesNo("shelfLife"), yesNo("documents"), decision]);
}
