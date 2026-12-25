import { limitReached, type ChatStore } from "./chat-store.ts";
import type { Transcribe, Transcript } from "./speech-to-text.ts";

/** A voice message or an audio file. The link comes from Discord. */
export type Audio = { url: string; type: string; bytes: number; seconds?: number | undefined };
export type Listen = (userId: string, audio: Audio) => Promise<Transcript | { problem: string }>;

const MAX_MINUTES = 10;
const MAX_BYTES = 25 * 1024 * 1024;

export const PROBLEMS = {
  tooLong: `That's too long for me. Could you keep it under ${MAX_MINUTES} minutes?`,
  silent: "I couldn't hear any words in that. Could you try again?",
};

type Options = { transcribe: Transcribe; store: ChatStore; dailyLimit: (userId: string) => number; fetchFn?: typeof fetch };

/** Turns what a user said into text. The audio is never saved. */
export function createListener({ transcribe, store, dailyLimit, fetchFn = fetch }: Options): Listen {
  return async (userId, { url, type, bytes, seconds }) => {
    if (bytes > MAX_BYTES || (seconds ?? 0) > MAX_MINUTES * 60) return { problem: PROBLEMS.tooLong };
    // Checked first, because listening costs credits too.
    const limit = dailyLimit(userId);
    if (!(await store.hasRequestsLeft(userId, limit))) return { problem: limitReached(limit) };
    const response = await fetchFn(url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error("Discord did not return the audio");
    // Discord adds "; codecs=..." to some types.
    const audio = new Blob([await response.arrayBuffer()], { type: type.split(";")[0]! });
    const heard = await transcribe(audio, seconds);
    return heard.text ? heard : { problem: PROBLEMS.silent };
  };
}
