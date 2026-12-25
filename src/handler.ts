import type { Answer, AskOptions } from "./agent.ts";
import type { Card } from "./cards.ts";
import type { ReadFiles, SentFile } from "./documents.ts";
import type { Audio, Listen } from "./listen.ts";
import { createKeyedQueue } from "./queue.ts";
import type { VoiceNote } from "./text-to-speech.ts";
import { escapeMarkdown, splitMessage, toDiscordMarkdown } from "./text.ts";

export type Incoming = {
  id: string;
  userId: string;
  isBot: boolean;
  isDM: boolean;
  /** A voice message, or an audio file. */
  audio?: Audio | undefined;
  /** Photos, PDFs and any other files. */
  files?: SentFile[];
  text: string;
  reply: (text: string) => Promise<void>;
  react: (emoji: string) => Promise<void>;
  sendVoice: (note: VoiceNote) => Promise<void>;
  /** Shows "typing" until the returned function is called. */
  typing: () => () => void;
};

type Options = {
  invited: ReadonlySet<string>;
  listen: Listen;
  readFiles: ReadFiles;
  answer: (userId: string, text: string, options?: AskOptions) => Promise<Answer>;
  /** Returns the reply as audio, or nothing if this user wants only text. */
  speak: (userId: string, text: string, asked: { spoken: boolean; readAloud: boolean }) => Promise<VoiceNote | undefined>;
  /** Sends a reply that has buttons or menus. */
  postCard: (userId: string, card: Card) => Promise<void>;
  logError: (what: string, error: unknown) => void;
};

export const REPLIES = {
  notInvited: "Hi! Ver is invite-only for now, so I can't help yet.",
  notHeard: "I couldn't listen to that. Try again in a minute, or type it out?",
  notSpoken: "I couldn't turn that into audio this time, so here it is only as text.",
  notRead: "I couldn't open that. Try again in a minute?",
  unavailable: "I can't think right now. Try again in a minute?",
};

const HEARD_LIMIT = 400;

/** Shows what Ver heard, in small text, so a mistake is easy to spot. */
const heardLine = (text: string) => `-# 🎙️ ${escapeMarkdown(text.length > HEARD_LIMIT ? `${text.slice(0, HEARD_LIMIT)}…` : text)}`;

export function createHandler({ invited, listen, readFiles, answer, speak, postCard, logError }: Options) {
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
      const files = message.files ?? [];
      if (!message.audio && !files.length && !message.text.trim()) return;

      const stopTyping = message.typing();
      const spoken = Boolean(message.audio);
      try {
        let { text } = message;
        let heardLanguage: string | undefined;
        if (message.audio) {
          const heard = await listen(message.userId, message.audio).catch((error) => {
            logError("listen", error);
            return { problem: REPLIES.notHeard };
          });
          if ("problem" in heard) return await message.reply(heard.problem);
          await message.reply(heardLine(heard.text));
          heardLanguage = heard.language;
          text = [text.trim(), heard.text].filter(Boolean).join("\n\n");
        }
        let document: string | undefined;
        if (files.length) {
          const read = await readFiles(message.userId, files).catch((error) => {
            logError("document", error);
            return { problem: REPLIES.notRead };
          });
          if ("problem" in read) return await message.reply(read.problem);
          document = read.document;
        }
        const reply = await answer(message.userId, text, { spoken, heard: heardLanguage, document }).catch((error) => logError("answer", error));
        if (reply === undefined) return await message.reply(REPLIES.unavailable);
        await deliver(message, reply, spoken);
      } finally {
        stopTyping();
      }
    });
  };

  async function deliver(message: Incoming, reply: Answer, spoken: boolean) {
    const { text, controls, reaction, readAloud = false } = typeof reply === "string" ? { text: reply } as Exclude<Answer, string> : reply;
    // Not awaited: a slow or failed reaction must not hold up the reply.
    if (reaction) message.react(reaction).catch((error) => logError("reaction", error));
    const parts = text ? splitMessage(toDiscordMarkdown(text)) : [];
    const last = controls && { title: "", lines: [], text: parts.pop() ?? "", ...controls };
    for (const part of parts) await message.reply(part);
    if (last) await postCard(message.userId, last);
    if (!text) return;
    // The text goes first, so nobody waits for the audio.
    try {
      const note = await speak(message.userId, text, { spoken, readAloud });
      if (note) await message.sendVoice(note);
    } catch (error) {
      logError("speak", error);
      if (readAloud) await message.reply(REPLIES.notSpoken);
    }
  }
}
