import type { AsUser, Transaction } from "./db.ts";
import type { ChatMessage } from "./sarvam.ts";

const HISTORY_LIMIT = 20;
const TODAY = "(now() at time zone 'Asia/Kolkata')::date";

export type ChatStore = ReturnType<typeof createChatStore>;

export function createChatStore(asUser: AsUser) {
  return {
    /** Counts one request and returns recent messages, or undefined if today's limit is used up. */
    start: (userId: string, dailyLimit: number) =>
      asUser(userId, async (query): Promise<ChatMessage[] | undefined> => {
        await query("insert into users (id) values ($1) on conflict (id) do update set dm_failures = 0", [userId]);
        const counted = await query(
          `insert into usage (user_id, day, requests) values ($1, ${TODAY}, 1)
           on conflict (user_id, day) do update set requests = usage.requests + 1 where usage.requests < $2
           returning requests`,
          [userId, dailyLimit],
        );
        if (!counted.length) return undefined;
        const rows = await query(
          `select role, content from messages
           where user_id = $1 and created_at > now() - interval '30 days' order by id desc limit $2`,
          [userId, HISTORY_LIMIT],
        );
        return rows.reverse().map(({ role, content }) => ({ role, content }));
      }),

    save: (userId: string, text: string, reply: string) =>
      asUser(userId, async (query) => {
        await query("insert into messages (user_id, role, content) values ($1, 'user', $2), ($1, 'assistant', $3)", [userId, text, reply]);
      }),
  };
}

export const deleteOldMessages = (transaction: Transaction) =>
  transaction(async (query) => {
    await query("delete from messages where created_at < now() - interval '30 days'");
    await query("delete from cards where created_at < now() - interval '30 days'");
  });
