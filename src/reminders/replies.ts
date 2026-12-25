import type { Answer } from "../agent.ts";
import type { Step } from "../chat-store.ts";
import type { Decide } from "../decisions.ts";
import { localize } from "../phrases.ts";
import { escapeMarkdown } from "../text.ts";
import { inIndia } from "../time.ts";
import { waitingForAnswer, type Reminder, type Reminders } from "./reminders.ts";

const FINISHED = {
  ask: "The reminder was just shown to the user, and this is their next message. Does the message say that this exact task is now finished?",
  yes: 'The user says they already did it, such as "done", "paid it", "ho gaya" or "kar diya"',
  no: "They will do it later, ask for more time, ask something, refuse, say it is not done, or talk about something else",
};
const MORE = {
  ask: "Besides saying that the task is finished, does the message ask for something else?",
  yes: "It has a question or a new request too",
  no: "It has nothing else",
};
const ALL = {
  ask: "The reminders were shown to the user, and `message` is what they say now, right after `ver_said`. Does the message say that every one of these tasks is finished?",
  yes: 'It covers all of them, such as "both", "both done", "all done", "dono ho gaye", "sab kar liya" or "everything"',
  no: 'It is about only one of them, does not say which, such as a bare "done" or "ho gaya", says something is not done yet, or is about something else',
};
// Prism takes a bare "done" for all of them, so the message also has to say so itself.
const NAMES_ALL = {
  ask: "Look only at the words of `message`. Is one of them a word for two or more things together, such as both, two, three, all or everything, in any language?",
  yes: 'Yes, such as "both done", "both", "dono ho gaye", "teeno", "sab kar liya", "दोनों", "ரெண்டும் முடிஞ்சது", "ಎರಡೂ ಆಯ್ತು"',
  no: 'No, it could be about a single thing, such as "done", "ho gaya", "kar liya", "did it", "முடிஞ்சது"',
};
const SURE = 0.7; // "ho gaya" scores from 0.74. One tap undoes a mistake.
const MAX_WAITING = 5;
const MAX_MESSAGE = 200;

export type ReadReply = (userId: string, text: string, language: string, lastReply?: string) => Promise<{ answer: Exclude<Answer, string>; steps: Step[] } | undefined>;

/** Notices when a message means that a reminder is done, in any language, and finishes it at once. Anything less clear is left to the agent. */
export function createReplyReader(decide: Decide, reminders: Reminders, clock: () => Date = () => new Date()): ReadReply {
  return async (userId, text, language, lastReply = "") => {
    if (text.length > MAX_MESSAGE) return undefined;
    const waiting = waitingForAnswer(await reminders.list(userId), clock());
    if (!waiting.length || waiting.length > MAX_WAITING) return undefined;
    const [group, ...answers] = await Promise.all([
      waiting.length > 1
        ? decide({ reminders: waiting.map((reminder) => reminder.text), ver_said: lastReply.slice(0, 500) || "(nothing)", message: text }, { all: ALL, named: NAMES_ALL, more: MORE })
        : undefined,
      ...waiting.map((reminder) => decide({ reminder: reminder.text, message: text }, { finished: FINISHED, more: MORE })),
    ]);
    const all = group && group.all >= SURE && group.named >= SURE && group.more < 0.4;
    const done = all ? waiting : waiting.filter((_, i) => answers[i]!.finished >= SURE);
    // "done" fits every waiting reminder, so with more than one the agent has to ask.
    if (!all && (done.length !== 1 || answers.some(({ more }) => more >= 0.4))) return undefined;
    const finished: { reminder: Reminder; line: string }[] = [];
    for (const reminder of done) {
      const result = await reminders.finish(userId, reminder.id, reminder.dueAt.toISOString());
      const next = result?.next ? ` ${localize(`Next: ${inIndia(result.next)}.`, language)}` : "";
      if (result) finished.push({ reminder, line: `**${escapeMarkdown(result.text)}**${next}` });
    }
    if (!finished.length) return undefined;
    const reopen = ({ id, dueAt }: Reminder) => ({ type: "reminder_reopen" as const, id, due: dueAt.toISOString() });
    const [first] = finished;
    const title = `✅ ${localize("Done!", language)}`;
    return {
      answer: finished.length === 1
        ? { text: `${title} ${first!.line}`, controls: { topic: "reminder", buttons: [{ label: "Not done yet", action: reopen(first!.reminder) }] } }
        : {
            text: `${title}\n${finished.map(({ line }) => `- ${line}`).join("\n")}`,
            controls: { topic: "reminder", menus: [{ placeholder: "Not done yet", options: finished.map(({ reminder }) => ({ label: reminder.text, action: reopen(reminder) })) }] },
          },
      steps: [{
        name: "finish_reminders", args: JSON.stringify({ ids: finished.map(({ reminder }) => reminder.id) }),
        result: JSON.stringify({ results: finished.map(({ reminder }) => ({ text: reminder.text, done: true })) }),
      }],
    };
  };
}
