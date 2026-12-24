import type { AsUser, Query, Transaction } from "./db.ts";
import type { WatchRequest } from "./github/watches.ts";
import type { FailedCheck } from "./github/items.ts";
import { createKeyedQueue } from "./queue.ts";
import type { FollowUp } from "./reminders/reminders.ts";

export type Action =
  | { type: "follow_up"; id: string; followUp: FollowUp }
  | { type: "reminder_done"; id: string; due: string }
  | { type: "snooze"; id: string; due: string; minutes: number }
  | { type: "connect" }
  | { type: "disconnect" }
  | { type: "watch"; request: WatchRequest }
  | { type: "mute"; repo: string; number: number }
  | { type: "explain"; repo: string; number: number; sha: string; checks: FailedCheck[] };

export type Button = { label: string; url: string } | { label: string; action: Action };

export type Tone = "good" | "bad" | "warning";

export type Card = {
  title: string;
  lines: string[];
  url?: string;
  footer?: string;
  /** Sets the colour of the card's edge. */
  tone?: Tone;
  /** Left out for GitHub, whose cards are deleted when the user disconnects it. */
  topic?: "reminder";
  buttons?: Button[];
  /** Only one of the buttons can be used. */
  pickOne?: boolean;
};

/** "blocked" means the user doesn't accept DMs. "rejected" means Discord will never accept this card. */
export type SendCard = (userId: string, cardId: string, card: Card) => Promise<"sent" | "blocked" | "rejected">;

export const MAX_DM_FAILURES = 3;

export async function addCard(query: Query, userId: string, card: Card, keys: string[] = []) {
  await query("insert into cards (user_id, card, keys) values ($1, $2, $3)", [userId, JSON.stringify(card), keys]);
}

export type Outbox = ReturnType<typeof createOutbox>;

export function createOutbox(asUser: AsUser, send: SendCard) {
  const enqueue = createKeyedQueue();
  const flush = (userId: string) =>
    enqueue(userId, async () => {
      const pending = await asUser(userId, (query) =>
        query(
          `select id::text, card from cards where user_id = $1 and sent_at is null
           and (select dm_failures from users where id = $1) < $2 order by cards.id`,
          [userId, MAX_DM_FAILURES],
        ));
      for (const { id, card } of pending) {
        const result = await send(userId, id, card);
        if (result === "blocked") {
          await asUser(userId, (query) => query("update users set dm_failures = dm_failures + 1 where id = $1", [userId]));
          return;
        }
        await asUser(userId, (query) => query("update cards set sent_at = now() where user_id = $1 and id = $2", [userId, id]));
      }
    });
  return {
    flush,
    async post(userId: string, card: Card) {
      await asUser(userId, (query) => addCard(query, userId, card));
      await flush(userId);
    },
  };
}

/** Marks a button as used. Returns its action, or undefined if it was used before or isn't this user's. */
export const claimButton = (asUser: AsUser, userId: string, cardId: string, index: number) =>
  asUser(userId, async (query): Promise<{ action: Action; card: Card; tapped: number[] } | undefined> => {
    const [row] = await query(
      `update cards set tapped = array_append(tapped, $3)
       where user_id = $1 and id = $2 and not $3 = any(tapped)
         and not (coalesce((card->>'pickOne')::boolean, false) and cardinality(tapped) > 0)
         and card->'buttons'->$3->'action' is not null
       returning card, tapped`,
      [userId, cardId, index],
    );
    return row && { action: row.card.buttons[index].action, card: row.card, tapped: row.tapped };
  });

export const releaseButton = (asUser: AsUser, userId: string, cardId: string, index: number) =>
  asUser(userId, (query) =>
    query("update cards set tapped = array_remove(tapped, $3) where user_id = $1 and id = $2", [userId, cardId, index]));

export const usersWithUnsentCards = (transaction: Transaction): Promise<string[]> =>
  transaction(async (query) => (await query("select distinct user_id from cards where sent_at is null")).map((row) => row.user_id));
