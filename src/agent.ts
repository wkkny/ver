import type { ChatStore } from "./chat-store.ts";
import type { Chat, ChatMessage } from "./sarvam.ts";

const INSTRUCTIONS = `You are Ver, a personal agent on Discord that helps people stop putting things off.
You are friendly, brief and a little cheeky about delays. Keep replies under 80 words unless asked for more.

Language: reply in the language and script of the user's latest message.
- English message: reply in English.
- Hinglish (Hindi in Latin letters): reply in Hinglish using Latin letters, never Devanagari.
Do not translate names, code or titles.

What works today: chatting, helping plan or break down a task, and drafting text the user can copy.
Not built yet: GitHub watching, email, reminders, briefings, and taking any action outside this chat.
Never claim or promise to do something that is not built yet. If asked for it, say plainly that it is coming.
If a request is unclear, ask one short question.`;

function now(date: Date) {
  return date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "full", timeStyle: "short" });
}

type Options = {
  chat: Chat;
  store: ChatStore;
  dailyLimit: (userId: string) => number;
  clock?: () => Date;
};

/** Keeps a separate conversation for each user. The model never sees or chooses a user ID. */
export function createAgent({ chat, store, dailyLimit, clock = () => new Date() }: Options) {
  return async (userId: string, text: string): Promise<string> => {
    const limit = dailyLimit(userId);
    const history = await store.start(userId, limit);
    if (!history) return `You've used all ${limit} of today's messages. The count resets at midnight, India time.`;
    const system: ChatMessage = { role: "system", content: `${INSTRUCTIONS}\n\nCurrent time in India: ${now(clock())}` };
    const reply = await chat([system, ...history, { role: "user", content: text }]);
    await store.save(userId, text, reply);
    return reply;
  };
}
