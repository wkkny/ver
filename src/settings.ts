import type { AsUser } from "./db.ts";

/** When Ver sends its reply as audio too. "when_spoken" means after a voice message. */
export const VOICE_REPLIES = ["when_spoken", "always", "never"] as const;
export type Settings = {
  voiceReplies: (typeof VOICE_REPLIES)[number];
  /** A tag from languages.ts, or null if it isn't known yet. */
  language: string | null;
  /** The user chose the language, so it doesn't follow their messages. */
  languageFixed: boolean;
};

const DEFAULTS: Settings = { voiceReplies: "when_spoken", language: null, languageFixed: false };

export type SettingsStore = ReturnType<typeof createSettings>;

export const createSettings = (asUser: AsUser) => ({
  get: (userId: string) =>
    asUser(userId, async (query): Promise<Settings> => {
      const [row] = await query("select voice_replies, language, language_fixed from users where id = $1", [userId]);
      return row ? { voiceReplies: row.voice_replies, language: row.language, languageFixed: row.language_fixed } : DEFAULTS;
    }),

  change: (userId: string, changes: Partial<Settings>) =>
    asUser(userId, async (query) => {
      const { voiceReplies = null, language = null, languageFixed = null } = changes;
      await query(
        `update users set voice_replies = coalesce($2, voice_replies), language = coalesce($3, language), language_fixed = coalesce($4, language_fixed)
         where id = $1`, [userId, voiceReplies, language, languageFixed]);
    }),
});
