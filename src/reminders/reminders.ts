import { addCard, MAX_DM_FAILURES, type Card } from "../cards.ts";
import type { AsUser, Query, Transaction } from "../db.ts";
import { escapeMarkdown } from "../text.ts";
import { inIndia, isWeekend, nextRepeat, type Repeat } from "../time.ts";

export const MAX_ACTIVE = 50;
const LATE_MS = 5 * 60_000;
const DAY = 1440;

export type FollowUp = { minutes: number; times: number };
export type Reminder = {
  id: string;
  text: string;
  firstAt: Date;
  repeat: Repeat;
  followUp: FollowUp;
  dueAt: Date;
  nextAt: Date | null;
  sent: number;
  sentAt: Date | null;
};
export type NewReminder = { text: string; at: Date; repeat: Repeat; followUp: FollowUp };

const toReminder = (row: any): Reminder => ({
  id: String(row.id), text: row.text, firstAt: row.first_at, repeat: row.repeat,
  followUp: { minutes: row.follow_up_minutes, times: row.follow_ups },
  dueAt: row.due_at, nextAt: row.next_at, sent: row.sent, sentAt: row.sent_at,
});

const REPEAT_NAMES: Record<Repeat, string> = {
  none: "", daily: "every day", weekdays: "every weekday", weekly: "every week", monthly: "every month",
};

export function describeInterval(minutes: number): string {
  const [size, unit] = minutes % 1440 === 0 ? [minutes / 1440, "day"] : minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return size === 1 ? `every ${unit}` : `every ${size} ${unit}s`;
}

export const describeFollowUp = ({ minutes, times }: FollowUp) =>
  times ? `${describeInterval(minutes)}, up to ${times} more ${times === 1 ? "time" : "times"}` : "just once";

export const describeWhen = (reminder: Pick<Reminder, "dueAt" | "repeat">) =>
  inIndia(reminder.dueAt) + (reminder.repeat === "none" ? "" : `, then ${REPEAT_NAMES[reminder.repeat]}`);

const FRESH_MS = 12 * 3_600_000;

/** Reminders that were sent in the last 12 hours and aren't done. A message such as "ho gaya" is probably about one of these. */
export const waitingForAnswer = (reminders: Reminder[], now: Date) =>
  reminders.filter(({ sent, sentAt }) => sent > 0 && sentAt && now.getTime() - sentAt.getTime() <= FRESH_MS);

const PRESETS: { label: string; followUp: FollowUp }[] = [
  { label: "Every 10 minutes", followUp: { minutes: 10, times: 3 } },
  { label: "Every 30 minutes", followUp: { minutes: 30, times: 3 } },
  { label: "Every hour", followUp: { minutes: 60, times: 3 } },
  { label: "Every day", followUp: { minutes: 1440, times: 3 } },
  { label: "Just once", followUp: { minutes: 60, times: 0 } },
];

/** Confirms a new reminder. If Ver chose the follow-ups, it offers the other choices. */
export function createdCard(reminder: Reminder, suggested: boolean): Card {
  const { minutes, times } = reminder.followUp;
  return {
    topic: "reminder",
    title: "⏰ Reminder set",
    lines: [
      `**${escapeMarkdown(reminder.text)}**`,
      describeWhen(reminder),
      (times ? `If you don't tap Done, I'll remind you ${describeFollowUp(reminder.followUp)}.` : "I'll remind you just once.") +
        (suggested ? " That's my suggestion." : ""),
    ],
    buttons: [{ label: "Delete", style: "danger", action: { type: "reminder_delete", id: reminder.id } }],
    ...(suggested && {
      menus: [{
        placeholder: "Change how often I follow up",
        once: true,
        options: PRESETS
          .filter(({ followUp }) => (times ? followUp.minutes !== minutes || !followUp.times : followUp.times > 0))
          .map(({ label, followUp }) => ({
            label, ...(followUp.times && { description: `Up to ${followUp.times} more times` }),
            action: { type: "follow_up", id: reminder.id, followUp },
          })),
      }],
    }),
  };
}

function dueCard(reminder: Reminder, now: Date): Card {
  const { times } = reminder.followUp;
  const count = reminder.sent + 1;
  const planned = new Date(Math.max(reminder.nextAt!.getTime(), reminder.dueAt.getTime()));
  const late = now.getTime() - planned.getTime() > LATE_MS;
  const lines = [
    ...(late ? [`I was offline. This was due ${inIndia(planned)}.`] : []),
    ...(count > 1 ? [`Reminder ${count} of ${times + 1}`] : []),
    ...(count > 1 && count > times ? [reminder.repeat === "none"
      ? "I won't remind you again about this one, but it stays on your list."
      : `That's the last one until ${inIndia(nextRepeat(reminder.firstAt, reminder.repeat, now)!)}.`] : []),
  ];
  const due = reminder.dueAt.toISOString();
  const text = escapeMarkdown(reminder.text);
  return {
    topic: "reminder",
    title: count > 1 ? `⏰ Still waiting: ${text}` : `⏰ ${text}`,
    lines,
    tone: "warning",
    pickOne: true,
    buttons: [
      { label: "Done", style: "good", action: { type: "reminder_done", id: reminder.id, due } },
      { label: "In 1 hour", action: { type: "snooze", id: reminder.id, due, minutes: 60 } },
    ],
    menus: [{
      placeholder: "Another time",
      options: ([["In 10 minutes", 10], ["In 3 hours", 180], ["Tomorrow", DAY], ["In a week", 7 * DAY]] as const)
        .map(([label, minutes]) => ({ label, action: { type: "snooze", id: reminder.id, due, minutes } })),
    }],
  };
}

export type Reminders = ReturnType<typeof createReminders>;

export function createReminders(asUser: AsUser, clock: () => Date = () => new Date()) {
  const load = async (query: Query, userId: string): Promise<Reminder[]> =>
    (await query("select * from reminders where user_id = $1 and done_at is null order by due_at, id", [userId])).map(toReminder);

  const lock = async (query: Query, userId: string, id: string): Promise<Reminder | undefined> =>
    (await query("select * from reminders where user_id = $1 and id = $2 and done_at is null for update", [userId, id])).map(toReminder)[0];

  /** Moves to the next repeat, or finishes a reminder that doesn't repeat. */
  async function advance(query: Query, userId: string, reminder: Reminder): Promise<Date | undefined> {
    const now = clock();
    const next = nextRepeat(reminder.firstAt, reminder.repeat, now > reminder.dueAt ? now : reminder.dueAt);
    if (next) {
      await query("update reminders set due_at = $3, next_at = $3, sent = 0 where user_id = $1 and id = $2", [userId, reminder.id, next]);
    } else {
      await query("update reminders set done_at = $3, next_at = null where user_id = $1 and id = $2", [userId, reminder.id, now]);
    }
    return next;
  }

  return {
    list: (userId: string) => asUser(userId, (query) => load(query, userId)),

    create: (userId: string, { text, at, repeat, followUp }: NewReminder) =>
      asUser(userId, async (query): Promise<Reminder | undefined> => {
        if ((await load(query, userId)).length >= MAX_ACTIVE) return undefined;
        const first = repeat === "weekdays" && isWeekend(at) ? nextRepeat(at, repeat, at)! : at;
        const [row] = await query(
          `insert into reminders (user_id, text, first_at, repeat, follow_up_minutes, follow_ups, due_at, next_at)
           values ($1, $2, $3, $4, $5, $6, $3, $3) returning *`,
          [userId, text, first, repeat, followUp.minutes, followUp.times],
        );
        return toReminder(row);
      }),

    /** Changes the parts that are given. A new time or repeat starts the reminder again. */
    change: (userId: string, id: string, changes: Partial<NewReminder>) =>
      asUser(userId, async (query): Promise<Reminder | undefined> => {
        const old = await lock(query, userId, id);
        if (!old) return undefined;
        const { text = old.text, followUp = old.followUp, repeat = old.repeat } = changes;
        const restart = changes.at !== undefined || repeat !== old.repeat;
        const now = clock();
        let first = changes.at ?? old.firstAt;
        if (restart && !changes.at) {
          first = old.dueAt > now ? old.dueAt : (nextRepeat(old.firstAt, old.repeat, now) ?? nextRepeat(old.dueAt, repeat, now) ?? old.dueAt);
        }
        if (restart && repeat === "weekdays" && isWeekend(first)) first = nextRepeat(first, repeat, first)!;
        // New follow-ups for a reminder that was already sent count from now.
        const again = !restart && changes.followUp && old.sent > 0 && followUp.times > 0;
        const nextAt = restart ? first : again ? new Date(now.getTime() + followUp.minutes * 60_000) : old.nextAt;
        const [row] = await query(
          `update reminders set text = $3, repeat = $4, follow_up_minutes = $5, follow_ups = $6, first_at = $7,
             due_at = $8, next_at = $9, sent = $10
           where user_id = $1 and id = $2 returning *`,
          [userId, id, text, repeat, followUp.minutes, followUp.times, first, restart ? first : old.dueAt, nextAt, restart ? 0 : again ? 1 : old.sent],
        );
        return toReminder(row);
      }),

    remove: (userId: string, ids: string[]) =>
      asUser(userId, (query) =>
        query("delete from reminders where user_id = $1 and id = any($2::bigint[]) and done_at is null returning text", [userId, ids])),

    /** `due` says which repeat was finished. Without it, the current one is. Returns what happens next, or undefined if there was nothing to finish. */
    finish: (userId: string, id: string, due?: string) =>
      asUser(userId, async (query): Promise<{ text: string; next?: Date } | undefined> => {
        const reminder = await lock(query, userId, id);
        if (!reminder || (due && reminder.dueAt.toISOString() !== due)) return undefined;
        const next = await advance(query, userId, reminder);
        return { text: reminder.text, ...(next && { next }) };
      }),

    /** Undoes `finish` for the repeat that was due at `due`, and follows up again after the usual time. */
    reopen: (userId: string, id: string, due: string) =>
      asUser(userId, async (query): Promise<Date | undefined> => {
        const [row] = await query("select * from reminders where user_id = $1 and id = $2 for update", [userId, id]);
        const next = row && new Date(clock().getTime() + row.follow_up_minutes * 60_000);
        // A later repeat that was already sent has replaced it.
        if (!next || (row.done_at === null && (row.sent > 0 || row.due_at.toISOString() <= due))) return undefined;
        await query("update reminders set done_at = null, due_at = $3, next_at = $4, sent = 1 where user_id = $1 and id = $2", [userId, id, due, next]);
        return next;
      }),

    snooze: (userId: string, id: string, due: string, minutes: number) =>
      asUser(userId, async (query): Promise<Date | undefined> => {
        const reminder = await lock(query, userId, id);
        if (!reminder || reminder.dueAt.toISOString() !== due) return undefined;
        // Whole days keep the reminder's time of day, not the time of the tap.
        const now = clock();
        let until = new Date(now.getTime() + minutes * 60_000);
        if (minutes % DAY === 0) {
          const dayBefore = endOfToday(now) + (minutes / DAY - 1) * DAY * 60_000;
          until = nextRepeat(reminder.dueAt, "daily", new Date(Math.max(dayBefore, reminder.dueAt.getTime())))!;
        }
        await query("update reminders set next_at = $3, sent = 0 where user_id = $1 and id = $2", [userId, id, until]);
        return until;
      }),

    /** Writes a card for every reminder that is due and plans its next message, in one step. */
    sendDue: (userId: string) =>
      asUser(userId, async (query) => {
        const now = clock();
        const waiting = (await query(
          "select * from reminders where user_id = $1 and done_at is null and next_at <= $2 order by next_at, id for update", [userId, now])).map(toReminder);
        for (const saved of waiting) {
          const reminder = catchUp(saved, now);
          await addCard(query, userId, dueCard(reminder, now));
          const following = reminder.sent < reminder.followUp.times ? new Date(now.getTime() + reminder.followUp.minutes * 60_000) : undefined;
          const repeat = nextRepeat(reminder.firstAt, reminder.repeat, now);
          const next = repeat && (!following || following > repeat) ? repeat : following;
          await query("update reminders set due_at = $3, next_at = $4, sent = $5, sent_at = $6 where user_id = $1 and id = $2",
            [userId, reminder.id, reminder.dueAt, next ?? null, reminder.sent + 1, now]);
        }
      }),
  };
}

/** If a newer repeat has started, moves to the latest one, so several missed repeats become one message. */
function catchUp(reminder: Reminder, now: Date): Reminder {
  let { dueAt } = reminder;
  for (let next = nextRepeat(reminder.firstAt, reminder.repeat, dueAt); next && next <= now; next = nextRepeat(reminder.firstAt, reminder.repeat, next)) dueAt = next;
  return dueAt === reminder.dueAt ? reminder : { ...reminder, dueAt, sent: 0 };
}

function endOfToday(now: Date) {
  const offset = 330 * 60_000;
  return Math.ceil((now.getTime() + offset + 1) / 86_400_000) * 86_400_000 - offset - 1;
}

export const usersWithDueReminders = (transaction: Transaction, now = new Date()): Promise<string[]> =>
  transaction(async (query) =>
    (await query(
      `select distinct user_id from reminders join users on users.id = user_id
       where done_at is null and next_at <= $1 and dm_failures < $2`, [now, MAX_DM_FAILURES])).map((row) => row.user_id));
