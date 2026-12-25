import { closeCard, withoutControls, type Action, type Card, type EditCard } from "./cards.ts";
import type { AsUser } from "./db.ts";
import { EXPIRED, REPLACED } from "./github/drafts.ts";
import { createKeyedQueue } from "./queue.ts";

type Row = { id: string; due_at: Date; sent: number; repeat: string; done_at: Date | null };
type About = Extract<Action, { type: "reminder_done" | "reminder_delete" | "reminder_reopen" | "post" }>;

const NEWEST = 50;
const keyOf = (about: About) => (about.type === "post" ? about.key : about.id);

/** The reminder or draft a card is about. Lists of reminders have menus instead of buttons, so they aren't about one. */
function aboutOf(card: Card): About | undefined {
  for (const button of card.buttons ?? []) {
    if ("action" in button && ["reminder_done", "reminder_delete", "reminder_reopen", "post"].includes(button.action.type)) return button.action as About;
  }
  return undefined;
}

/** Tells whether a card's buttons no longer make sense, and what to write on it. */
function outdated(about: About, row: Row | undefined, replaced: boolean): { result?: string } | undefined {
  if (about.type === "post") return replaced ? { result: REPLACED } : new Date(about.expires) <= new Date() ? { result: EXPIRED } : undefined;
  if (!row) return { result: "Reminder deleted." };
  if (about.type === "reminder_reopen") return row.done_at === null && (row.sent > 0 || row.due_at.toISOString() <= about.due) ? {} : undefined;
  if (row.done_at) return { result: "Done! 🎉" };
  if (about.type === "reminder_done") return replaced || row.sent === 0 || row.due_at.toISOString() !== about.due ? {} : undefined;
  return row.repeat === "none" && row.sent > 0 ? {} : undefined; // The card for the due reminder has the buttons now.
}

/** Removes the buttons and menus from reminder and draft cards that were overtaken, such as when the user typed "done" or a newer card came. */
export function createTidy(asUser: AsUser, edit: EditCard, logError: (what: string, error: unknown) => void) {
  const enqueue = createKeyedQueue();
  return (userId: string): Promise<void> =>
    enqueue(userId, async () => {
      const { cards, rows } = await asUser(userId, async (query) => {
        const saved: { id: string; message_id: string; card: Card }[] = await query(
          `select id::text, message_id, card from cards
           where user_id = $1 and message_id is not null and not closed and card->>'topic' in ('reminder', 'draft') order by cards.id desc limit $2`, [userId, NEWEST]);
        const cards = saved.flatMap((entry) => {
          const about = aboutOf(entry.card);
          return about ? [{ ...entry, about }] : [];
        });
        const rows: Row[] = cards.length
          ? await query("select id::text, due_at, sent, repeat, done_at from reminders where user_id = $1 and id = any($2::bigint[])", [userId, cards.flatMap(({ about }) => (about.type === "post" ? [] : [about.id]))]) : [];
        return { cards, rows: new Map(rows.map((row) => [row.id, row])) };
      });
      const shown = new Set<string>();
      for (const { id, message_id, card, about } of cards) {
        const old = outdated(about, rows.get(keyOf(about)), shown.has(keyOf(about)));
        if (about.type === "reminder_done" || about.type === "post") shown.add(keyOf(about));
        if (!old) continue;
        try {
          await edit(userId, message_id, id, withoutControls(card), old.result);
          await closeCard(asUser, userId, id);
        } catch (error) {
          logError("tidy", error); // Tried again next time.
        }
      }
    });
}
