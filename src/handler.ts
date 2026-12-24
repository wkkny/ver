import { createKeyedQueue } from "./queue.ts";
import { splitMessage, toDiscordMarkdown } from "./text.ts";

export type Incoming = {
  id: string;
  userId: string;
  isBot: boolean;
  isDM: boolean;
  isVoice: boolean;
  hasAttachment: boolean;
  text: string;
  reply: (text: string) => Promise<void>;
  /** Shows "typing" until the returned function is called. */
  typing: () => () => void;
};

type Options = {
  invited: ReadonlySet<string>;
  answer: (userId: string, text: string) => Promise<string>;
  logError: (what: string, error: unknown) => void;
};

export const REPLIES = {
  notInvited: "Hi! Ver is invite-only for now, so I can't help yet.",
  voice: "I can only read text here. Voice is coming in the Mac app.",
  attachment: "I can only read text for now. Could you type it out?",
  unavailable: "I can't think right now. Try again in a minute?",
};

export function createHandler({ invited, answer, logError }: Options) {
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
      if (message.isVoice) return message.reply(REPLIES.voice);
      if (!message.text.trim()) return message.hasAttachment ? message.reply(REPLIES.attachment) : undefined;

      const stopTyping = message.typing();
      let text: string;
      try {
        text = await answer(message.userId, message.text);
      } catch (error) {
        logError("answer", error);
        text = REPLIES.unavailable;
      } finally {
        stopTyping();
      }
      for (const part of splitMessage(toDiscordMarkdown(text))) await message.reply(part);
    });
  };
}
