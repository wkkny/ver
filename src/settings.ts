import type { AsUser } from "./db.ts";

/** When Ver sends its reply as audio too. "when_spoken" means after a voice message. */
export const VOICE_REPLIES = ["when_spoken", "always", "never"] as const;
export type Settings = { voiceReplies: (typeof VOICE_REPLIES)[number] };

const DEFAULTS: Settings = { voiceReplies: "when_spoken" };

export type SettingsStore = ReturnType<typeof createSettings>;

export const createSettings = (asUser: AsUser) => ({
  get: (userId: string) =>
    asUser(userId, async (query): Promise<Settings> => {
      const [row] = await query("select voice_replies from users where id = $1", [userId]);
      return row ? { voiceReplies: row.voice_replies } : DEFAULTS;
    }),

  change: (userId: string, changes: Partial<Settings>) =>
    asUser(userId, async (query) => {
      if (changes.voiceReplies) await query("update users set voice_replies = $2 where id = $1", [userId, changes.voiceReplies]);
    }),
});
