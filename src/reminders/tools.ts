import type { Outbox } from "../cards.ts";
import { defineTool, ResultWithControls, type Args, type Toolset } from "../tools.ts";
import { inIndia, parseIndiaTime, REPEATS, type Repeat } from "../time.ts";
import { createdCard, describeFollowUp, describeWhen, MAX_ACTIVE, waitingForAnswer, type FollowUp, type NewReminder, type Reminder, type Reminders } from "./reminders.ts";

const MAX_TEXT = 200;
const YEAR_MS = 366 * 86_400_000;

const SUGGESTED: Record<string, FollowUp> = {
  task: { minutes: 60, times: 3 },
  urgent: { minutes: 10, times: 3 },
  big_task: { minutes: 1440, times: 3 },
  event: { minutes: 60, times: 0 },
};

const text = { type: "string", description: "What to do, short and in the user's words, such as: Pay the electricity bill. Leave out \"remind me\"." };
const at = { type: "string", description: "India time as YYYY-MM-DDTHH:MM. Use 09:00 if the user names only a day. If they name a time that has passed today, use tomorrow." };
const inMinutes = { type: "integer", description: "Use this instead of `at` for times like \"in 20 minutes\" or \"in 2 hours\"." };
const repeat = { type: "string", enum: REPEATS, description: "How often the whole reminder comes back. weekly and monthly use the day in `at`." };
const minutes = { type: "integer", description: "Minutes between follow-ups. Only if the user said how often to follow up." };
const times = { type: "integer", description: "How many follow-ups, 0 for none. Only if the user said how many." };
const id = { type: "string", description: "ID from list_reminders" };
const ids = { type: "array", items: { type: "string" }, description: "IDs from list_reminders" };

const definitions = [
  defineTool("create_reminder", "Set a reminder. Only when the user asks for one. If they gave no time, ask when.", {
    text, at, in_minutes: inMinutes, repeat,
    kind: {
      type: "string", enum: Object.keys(SUGGESTED),
      description: "Decides how Ver follows up. task: anything to do or finish, such as bills, calls and chores. urgent: must happen right then, like medicine. big_task: takes days. event: a meeting or appointment to attend, with nothing to finish.",
    },
    follow_up_minutes: minutes, follow_up_times: times,
  }, ["text", "kind"]),
  defineTool("list_reminders", "List active and overdue reminders with their IDs."),
  defineTool("change_reminder", "Change a reminder's text, time, repeat or follow-ups. Get the ID from list_reminders first. Give only what changes.", {
    id, text, at, in_minutes: inMinutes, repeat, follow_up_minutes: minutes, follow_up_times: times,
  }, ["id"]),
  defineTool("finish_reminders", "Mark reminders as done, when the user says they did it. Get the IDs from list_reminders first.", { ids }, ["ids"]),
  defineTool("delete_reminders", "Delete reminders the user no longer wants, including all repeats. Get the IDs from list_reminders first.", { ids }, ["ids"]),
];

const given = (value: unknown) => value !== undefined && value !== null && value !== "";
const toIds = (value: unknown) => [value].flat().map(String).filter((entry) => /^\d{1,18}$/.test(entry));

export function createReminderTools(reminders: Reminders, outbox: Outbox, clock: () => Date = () => new Date()): Toolset {
  function readTime(args: Args): { at?: Date } | { problem: string } {
    if (given(args.in_minutes)) {
      const amount = Number(args.in_minutes);
      if (!(amount >= 1 && amount * 60_000 <= YEAR_MS)) return { problem: "That time isn't valid. Ask when." };
      return { at: new Date(clock().getTime() + amount * 60_000) };
    }
    if (!given(args.at)) return {};
    const time = parseIndiaTime(String(args.at));
    if (!time) return { problem: "That time isn't valid. Use YYYY-MM-DDTHH:MM." };
    if (time <= clock()) return { problem: `${inIndia(time)} has passed. Use the next time that fits, or ask when.` };
    if (time.getTime() - clock().getTime() > YEAR_MS) return { problem: "Reminders can be set up to a year ahead." };
    return { at: time };
  }

  function readFollowUp(args: Args, fallback: FollowUp): { followUp?: FollowUp } | { problem: string } {
    if (!given(args.follow_up_minutes) && !given(args.follow_up_times)) return {};
    const followUp = {
      minutes: given(args.follow_up_minutes) ? Number(args.follow_up_minutes) : fallback.minutes,
      times: given(args.follow_up_times) ? Number(args.follow_up_times) : fallback.times || 3,
    };
    const valid = Number.isInteger(followUp.minutes) && Number.isInteger(followUp.times) &&
      followUp.minutes >= 5 && followUp.minutes <= 7 * 1440 && followUp.times >= 0 && followUp.times <= 10;
    return valid ? { followUp } : { problem: "Follow-ups can be 5 minutes to 7 days apart, up to 10 times." };
  }

  const isRepeat = (value: unknown): value is Repeat => REPEATS.includes(value as Repeat);
  const show = (reminder: Reminder) => ({
    id: reminder.id,
    text: reminder.text,
    when: describeWhen(reminder),
    ...(reminder.dueAt <= clock() && { overdue: true }),
    ...(reminder.nextAt && reminder.nextAt.getTime() !== reminder.dueAt.getTime() && { next_message: inIndia(reminder.nextAt) }),
    follow_ups: describeFollowUp(reminder.followUp),
  });

  const tools: Record<string, (userId: string, args: Args) => Promise<unknown>> = {
    async create_reminder(userId, args) {
      const what = String(args.text ?? "").trim().slice(0, MAX_TEXT);
      if (!what) return { problem: "Ask what the reminder is for." };
      const time = readTime(args);
      if ("problem" in time) return time;
      if (!time.at) return { problem: "Ask when." };
      const suggestion = Object.hasOwn(SUGGESTED, args.kind) ? SUGGESTED[args.kind]! : SUGGESTED.task!;
      const chosen = readFollowUp(args, suggestion);
      if ("problem" in chosen) return chosen;
      const same = (await reminders.list(userId)).find((old) =>
        old.text.toLowerCase() === what.toLowerCase() && old.dueAt.getTime() === time.at!.getTime());
      if (same) return { already_set: show(same), note: "This exact reminder already exists, so nothing was added." };
      const reminder = await reminders.create(userId, {
        text: what, at: time.at, repeat: isRepeat(args.repeat) ? args.repeat : "none", followUp: chosen.followUp ?? suggestion,
      });
      if (!reminder) return { problem: `The limit is ${MAX_ACTIVE} reminders. Finish or delete one first.` };
      await outbox.post(userId, createdCard(reminder, !chosen.followUp));
      return { created: show(reminder), note: "A card with the details and follow-up choices was sent. Reply with one short sentence and don't repeat them." };
    },

    async list_reminders(userId) {
      const all = await reminders.list(userId);
      if (!all.length) return { reminders: [] };
      // Finishing a repeat that isn't due yet would skip it.
      const open = all.filter((reminder) => reminder.repeat === "none" || reminder.dueAt <= clock());
      const option = (reminder: Reminder) => ({ label: reminder.text, description: describeWhen(reminder) });
      return new ResultWithControls({ reminders: all.map(show) }, {
        topic: "reminder",
        menus: [
          ...(open.length ? [{
            placeholder: "Mark one as done",
            options: open.slice(0, 25).map((reminder) => ({ ...option(reminder), action: { type: "reminder_done" as const, id: reminder.id, due: reminder.dueAt.toISOString() } })),
          }] : []),
          {
            placeholder: "Delete one",
            options: all.slice(0, 25).map((reminder) => ({ ...option(reminder), action: { type: "reminder_delete" as const, id: reminder.id } })),
          },
        ],
      });
    },

    async change_reminder(userId, args) {
      const [reminderId] = toIds(args.id);
      const current = (await reminders.list(userId)).find((reminder) => reminder.id === reminderId);
      if (!current) return { problem: "No active reminder has that ID. Use list_reminders." };
      const time = readTime(args);
      if ("problem" in time) return time;
      const chosen = readFollowUp(args, current.followUp);
      if ("problem" in chosen) return chosen;
      const changes: Partial<NewReminder> = {
        ...time, ...chosen,
        ...(given(args.text) && { text: String(args.text).trim().slice(0, MAX_TEXT) }),
        ...(isRepeat(args.repeat) && { repeat: args.repeat }),
      };
      if (!Object.keys(changes).length) return { problem: "Ask what to change." };
      const changed = await reminders.change(userId, current.id, changes);
      return changed ? { changed: show(changed) } : { problem: "That reminder is already finished." };
    },

    async finish_reminders(userId, args) {
      const wanted = new Set(toIds(args.ids));
      const chosen = (await reminders.list(userId)).filter((reminder) => wanted.has(reminder.id));
      if (!chosen.length) return { problem: "No active reminder has that ID. Use list_reminders." };
      const results = [];
      for (const reminder of chosen) {
        // Finishing a repeat that isn't due yet would silently skip it.
        if (reminder.repeat !== "none" && reminder.dueAt > clock()) {
          results.push({ text: reminder.text, already_done_until: inIndia(reminder.dueAt) });
          continue;
        }
        const finished = await reminders.finish(userId, reminder.id);
        if (finished) results.push({ text: finished.text, done: true, ...(finished.next && { next: inIndia(finished.next) }) });
      }
      return { results };
    },

    async delete_reminders(userId, args) {
      const removed = await reminders.remove(userId, toIds(args.ids));
      return removed.length ? { deleted: removed.map((row) => row.text) } : { problem: "No active reminder has that ID. Nothing was deleted." };
    },
  };

  return {
    definitions,
    run: async (userId, name, args) => (Object.hasOwn(tools, name) ? tools[name]!(userId, args) : { problem: "There is no such tool." }),
    describe: async () => "",
    // Reminder cards aren't part of the chat, so without this the model can't know what "done" is about.
    async expect(userId) {
      const waiting = waitingForAnswer(await reminders.list(userId), clock());
      if (!waiting.length) return "";
      return `Reminders you sent that aren't marked as done yet: ${JSON.stringify(waiting.map(({ id, text }) => ({ id, text })))}. ` +
        "If the user says they did one, call finish_reminders with its ID. A bare \"done\" or \"ho gaya\" counts, in any language. If several fit, ask which one. Congratulating them without the tool leaves the reminder on.";
    },
  };
}
