import type { Answer, AskOptions } from "./agent.ts";
import type { Card } from "./cards.ts";
import type { Audio, Listen } from "./listen.ts";
import { createKeyedQueue } from "./queue.ts";
import { escapeMarkdown, splitMessage, toDiscordMarkdown } from "./text.ts";

export type Incoming = {
  id: string;
  userId: string;
  isBot: boolean;
  isDM: boolean;
  /** A voice message, or an audio file. */
  audio?: Audio | undefined;
  hasAttachment: boolean;
  text: string;
  reply: (text: string) => Promise<void>;
  react: (emoji: string) => Promise<void>;
  /** Shows "typing" until the returned function is called. */
  typing: () => () => void;
};

type Options = {
  invited: ReadonlySet<string>;
  listen: Listen;
  answer: (userId: string, text: string, options?: AskOptions) => Promise<Answer>;
  /** Sends a reply that has buttons or menus. */
  postCard: (userId: string, card: Card) => Promise<void>;
  logError: (what: string, error: unknown) => void;
};

export const REPLIES = {
  notInvited: "Hi! Ver is invite-only for now, so I can't help yet.",
  notHeard: "I couldn't listen to that. Try again in a minute, or type it out?",
  attachment: "I can only use text and audio for now. Could you type it out, or send a voice message?",
  unavailable: "I can't think right now. Try again in a minute?",
};

const HEARD_LIMIT = 400;

/** Shows what Ver heard, in small text, so a mistake is easy to spot. */
const heardLine = (text: string) => `-# 🎙️ ${escapeMarkdown(text.length > HEARD_LIMIT ? `${text.slice(0, HEARD_LIMIT)}…` : text)}`;

export function createHandler({ invited, listen, answer, postCard, logError }: Options) {
  const enqueue = createKeyedQueue();
  const turnedAway = new Set<string>();
  const seen = new Set<string>();

  return async (message: Incoming): Promise<void> => {
    if (message.isBot || !message.isDM || seen.has(message.id)) return;
    seen.add(message.id);
    if (seen.size > 1000) seen.delete(seen.values().next().value!);

    if (!invited.has(message.userId)) {
      if (turnedAway.has(message.userId)) return;
      turnedAway.add(message.userId);
      return message.reply(REPLIES.notInvited);
    }

    await enqueue(message.userId, async () => {
      if (!message.audio && !message.text.trim()) return message.hasAttachment ? message.reply(REPLIES.attachment) : undefined;

      const stopTyping = message.typing();
      let reply: Answer;
      try {
        let { text } = message;
        if (message.audio) {
          const heard = await listen(message.userId, message.audio).catch((error) => {
            logError("listen", error);
            return { problem: REPLIES.notHeard };
          });
          if ("problem" in heard) return await message.reply(heard.problem);
          await message.reply(heardLine(heard.text));
          text = [text.trim(), heard.text].filter(Boolean).join("\n\n");
        }
        reply = await answer(message.userId, text, { spoken: Boolean(message.audio) });
      } catch (error) {
        logError("answer", error);
        reply = REPLIES.unavailable;
      } finally {
        stopTyping();
      }
      const { text, controls, reaction } = typeof reply === "string" ? { text: reply, controls: undefined, reaction: undefined } : reply;
      // Not awaited: a slow or failed reaction must not hold up the reply.
      if (reaction) message.react(reaction).catch((error) => logError("reaction", error));
      const parts = text ? splitMessage(toDiscordMarkdown(text)) : [];
      const last = controls && { title: "", lines: [], text: parts.pop() ?? "", ...controls };
      for (const part of parts) await message.reply(part);
      if (last) await postCard(message.userId, last);
    });
  };
}
