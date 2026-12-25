import type { Answer } from "../agent.ts";
import type { Step } from "../chat-store.ts";
import type { Decide } from "../decisions.ts";
import { localize } from "../phrases.ts";
import { escapeMarkdown } from "../text.ts";
import { inIndia } from "../time.ts";
import type { Reminders } from "./reminders.ts";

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
const SURE = 0.85; // Finishing the wrong reminder is worse than asking.
const FRESH_HOURS = 12;
const MAX_WAITING = 5;
const MAX_MESSAGE = 200;

export type ReadReply = (userId: string, text: string, language: string) => Promise<{ answer: Exclude<Answer, string>; steps: Step[] } | undefined>;

/** Notices when a message means that a reminder is done, in any language, and finishes it at once. Anything less clear is left to the agent. */
export function createReplyReader(decide: Decide, reminders: Reminders, clock: () => Date = () => new Date()): ReadReply {
  return async (userId, text, language) => {
    if (text.length > MAX_MESSAGE) return undefined;
    const since = clock().getTime() - FRESH_HOURS * 3_600_000;
    const waiting = (await reminders.list(userId)).filter((reminder) => reminder.sent > 0 && (reminder.sentAt?.getTime() ?? 0) >= since);
    if (!waiting.length || waiting.length > MAX_WAITING) return undefined;
    const answers = await Promise.all(waiting.map((reminder) => decide({ reminder: reminder.text, message: text }, { finished: FINISHED, more: MORE })));
    const done = waiting.filter((_, i) => answers[i]!.finished >= SURE);
    // "done" fits every waiting reminder, so with more than one the agent has to ask.
    if (done.length !== 1 || answers.some(({ more }) => more >= 0.4)) return undefined;
    const [reminder] = done;
    const finished = await reminders.finish(userId, reminder!.id, reminder!.dueAt.toISOString());
    if (!finished) return undefined;
    const next = finished.next ? ` ${localize(`Next: ${inIndia(finished.next)}.`, language)}` : "";
    return {
      answer: {
        text: `✅ ${localize("Done!", language)} **${escapeMarkdown(finished.text)}**${next}`,
        controls: {
          topic: "reminder",
          buttons: [{ label: "Not done yet", action: { type: "reminder_reopen", id: reminder!.id, due: reminder!.dueAt.toISOString() } }],
        },
      },
      steps: [{ name: "finish_reminders", args: JSON.stringify({ ids: [reminder!.id] }), result: JSON.stringify({ results: [{ text: finished.text, done: true }] }) }],
    };
  };
}
