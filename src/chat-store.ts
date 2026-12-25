import type { AsUser, Transaction } from "./db.ts";
import type { ChatMessage } from "./sarvam.ts";

const HISTORY_LIMIT = 20;
const STEP_RESULT_LIMIT = 400;
const TODAY = "(now() at time zone 'Asia/Kolkata')::date";

export const limitReached = (limit: number) => `You've used all ${limit} of today's messages. The count resets at midnight, India time.`;

/** A tool the model used, with the start of its result. */
export type Step = { name: string; args: string; result: string };

export type ChatStore = ReturnType<typeof createChatStore>;

export function createChatStore(asUser: AsUser) {
  return {
    /** Makes sure the user has a record, for someone who taps a button before writing anything. */
    ensureUser: (userId: string) =>
      asUser(userId, async (query) => {
        await query("insert into users (id) values ($1) on conflict (id) do update set dm_failures = 0", [userId]);
      }),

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
          `select id::text, role, content, steps from messages
           where user_id = $1 and created_at > now() - interval '30 days' order by id desc limit $2`,
          [userId, HISTORY_LIMIT],
        );
        return rows.reverse().flatMap(toMessages);
      }),

    hasRequestsLeft: (userId: string, dailyLimit: number) =>
      asUser(userId, async (query): Promise<boolean> =>
        !(await query(`select 1 from usage where user_id = $1 and day = ${TODAY} and requests >= $2`, [userId, dailyLimit])).length),

    save: (userId: string, text: string, reply: string, steps: Step[] = []) =>
      asUser(userId, async (query) => {
        await query("insert into messages (user_id, role, content, steps) values ($1, 'user', $2, null), ($1, 'assistant', $3, $4)",
          [userId, text, reply, steps.length ? JSON.stringify(steps.map((step) => ({ ...step, result: step.result.slice(0, STEP_RESULT_LIMIT) }))) : null]);
      }),
  };
}

function toMessages({ id, role, content, steps }: { id: string; role: "user" | "assistant"; content: string; steps: Step[] | null }): ChatMessage[] {
  if (!steps) return [{ role, content }];
  const calls = steps.map(({ name, args }, i) => ({ id: `past-${id}-${i}`, type: "function" as const, function: { name, arguments: args } }));
  return [
    { role: "assistant", content: "", tool_calls: calls },
    ...steps.map(({ result }, i): ChatMessage => ({ role: "tool", tool_call_id: calls[i]!.id, content: result })),
    { role, content },
  ];
}

export const deleteOldData = (transaction: Transaction) =>
  transaction(async (query) => {
    await query("delete from messages where created_at < now() - interval '30 days'");
    await query("delete from reminders where done_at < now() - interval '30 days'");
    await query("delete from cards where created_at < now() - interval '30 days'");
  });
