import type { AsUser, Query, Transaction } from "./db.ts";
import type { PostAction } from "./github/drafts.ts";
import type { WatchRequest } from "./github/watches.ts";
import type { FailedCheck } from "./github/items.ts";
import { createKeyedQueue } from "./queue.ts";
import type { FollowUp } from "./reminders/reminders.ts";

export type Action =
  | { type: "follow_up"; id: string; followUp: FollowUp }
  | { type: "reminder_done"; id: string; due: string }
  | { type: "reminder_reopen"; id: string; due: string }
  | { type: "snooze"; id: string; due: string; minutes: number }
  | { type: "connect" }
  | { type: "disconnect" }
  | { type: "watch"; request: WatchRequest }
  | { type: "mute"; repo: string; number: number; minutes?: number }
  | { type: "unmute"; repo: string | null; number: number }
  | { type: "stop_watch"; id: string }
  | { type: "reminder_delete"; id: string }
  | PostAction
  | { type: "discard" }
  | { type: "draft_review"; repo: string; number: number }
  | { type: "explain"; repo: string; number: number; sha: string; checks: FailedCheck[] };

export type Button = { label: string; url: string } | { label: string; action: Action; style?: "main" | "good" | "danger" };

/** A dropdown. Each choice runs its own action. */
export type Menu = {
  placeholder: string;
  options: { label: string; description?: string; action: Action }[];
  /** The options are alternatives, so picking one uses up the menu. Otherwise only the picked option goes away. */
  once?: boolean;
};

export type Controls = { buttons?: Button[]; menus?: Menu[] };

export type Tone = "good" | "bad" | "warning";

export type Card = Controls & {
  title: string;
  lines: string[];
  /** Text shown below the lines exactly as it is, never translated, such as a draft. */
  quote?: string;
  /** Sends an ordinary message with this text instead of a card. */
  text?: string;
  url?: string;
  footer?: string;
  /** Sets the colour of the card's edge. */
  tone?: Tone;
  /** Every card except a reminder is deleted when the user disconnects GitHub. */
  topic?: "reminder" | "draft";
  /** Only one button or option can be used. */
  pickOne?: boolean;
};

/** "blocked" means the user doesn't accept DMs. "rejected" means Discord will never accept this card. */
export type SendCard = (userId: string, cardId: string, card: Card) => Promise<{ messageId: string } | "blocked" | "rejected">;
/** Redraws a card that was already sent, with an optional line about the result. */
export type EditCard = (userId: string, messageId: string, cardId: string, card: Card, result?: string) => Promise<void>;

export const MAX_DM_FAILURES = 3;

export async function addCard(query: Query, userId: string, card: Card, keys: string[] = [], held = false) {
  await query("insert into cards (user_id, card, keys, held) values ($1, $2, $3, $4)", [userId, JSON.stringify(card), keys, held]);
}

export type Outbox = ReturnType<typeof createOutbox>;

export function createOutbox(asUser: AsUser, send: SendCard) {
  const enqueue = createKeyedQueue();
  const flush = (userId: string) =>
    enqueue(userId, async () => {
      const pending = await asUser(userId, (query) =>
        query(
          `select id::text, card from cards where user_id = $1 and sent_at is null and not held
           and (select dm_failures from users where id = $1) < $2 order by cards.id`,
          [userId, MAX_DM_FAILURES],
        ));
      for (const { id, card } of pending) {
        const result = await send(userId, id, card);
        if (result === "blocked") {
          await asUser(userId, (query) => query("update users set dm_failures = dm_failures + 1 where id = $1", [userId]));
          return;
        }
        await asUser(userId, (query) => query("update cards set sent_at = now(), message_id = $3 where user_id = $1 and id = $2",
          [userId, id, result === "rejected" ? null : result.messageId]));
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

const MENU_STEP = 100;

/** Buttons are numbered from 0. Options of the first menu start at 100, of the second at 200. */
export const optionIndex = (menu: number, option: number) => (menu + 1) * MENU_STEP + option;

function findControl(card: Card, index: number): { action: Action; menu?: number } | undefined {
  if (index < MENU_STEP) {
    const button = card.buttons?.[index];
    return button && "action" in button ? { action: button.action } : undefined;
  }
  const menu = Math.floor(index / MENU_STEP) - 1;
  const option = card.menus?.[menu]?.options[index % MENU_STEP];
  return option && { action: option.action, menu };
}

/** True for a choice in a list of different things, where the others stay useful. */
export const isListItem = (card: Card, index: number) => index >= MENU_STEP && !card.pickOne && !card.menus?.[Math.floor(index / MENU_STEP) - 1]?.once;

/** The same reminder can be in a "done" and a "delete" list. */
function listedReminder(card: Card, index: number): string | undefined {
  const action = isListItem(card, index) ? findControl(card, index)?.action : undefined;
  return action?.type === "reminder_done" || action?.type === "reminder_delete" ? action.id : undefined;
}

export function isUsed(card: Card, index: number, tapped: number[]): boolean {
  if (tapped.includes(index) || (card.pickOne && tapped.length > 0)) return true;
  const reminder = listedReminder(card, index);
  if (reminder && tapped.some((used) => listedReminder(card, used) === reminder)) return true;
  const menu = Math.floor(index / MENU_STEP) - 1;
  return Boolean(card.menus?.[menu]?.once) && tapped.some((used) => Math.floor(used / MENU_STEP) - 1 === menu);
}

/** Marks a button or option as used. Returns its action, or undefined if it was used before or isn't this user's. */
export const claimControl = (asUser: AsUser, userId: string, cardId: string, index: number) =>
  asUser(userId, async (query): Promise<{ action: Action; card: Card; tapped: number[] } | undefined> => {
    const [row] = await query("select card, tapped from cards where user_id = $1 and id = $2 for update", [userId, cardId]);
    const control = row && findControl(row.card, index);
    if (!control || isUsed(row.card, index, row.tapped)) return undefined;
    const tapped = [...row.tapped, index];
    await query("update cards set tapped = $3 where user_id = $1 and id = $2", [userId, cardId, tapped]);
    return { action: control.action, card: row.card, tapped };
  });

export const releaseControl = (asUser: AsUser, userId: string, cardId: string, index: number) =>
  asUser(userId, (query) =>
    query("update cards set tapped = array_remove(tapped, $3) where user_id = $1 and id = $2", [userId, cardId, index]));

/** The card with nothing left to tap. Links stay, because they always work. */
export const withoutControls = (card: Card): Card => ({ ...card, buttons: card.buttons?.filter((button) => "url" in button) ?? [], menus: [] });

export const closeCard = (asUser: AsUser, userId: string, cardId: string) =>
  asUser(userId, (query) => query("update cards set closed = true where user_id = $1 and id = $2", [userId, cardId]));

export const usersWithUnsentCards = (transaction: Transaction): Promise<string[]> =>
  transaction(async (query) => (await query("select distinct user_id from cards where sent_at is null and not held")).map((row) => row.user_id));
