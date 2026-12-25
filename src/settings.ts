import type { AsUser } from "./db.ts";

/** When Ver sends its reply as audio too. "never" means only when asked, and "when_spoken" means after a voice message. */
export const VOICE_REPLIES = ["when_spoken", "always", "never"] as const;
/** "important_first" holds back GitHub alerts that can wait, and sends them later as one summary. */
export const ALERT_STYLES = ["important_first", "everything"] as const;
export type Settings = {
  voiceReplies: (typeof VOICE_REPLIES)[number];
  /** A tag from languages.ts, or null if it isn't known yet. */
  language: string | null;
  /** The user chose the language, so it doesn't follow their messages. */
  languageFixed: boolean;
  alertStyle: (typeof ALERT_STYLES)[number];
};

const DEFAULTS: Settings = { voiceReplies: "never", language: null, languageFixed: false, alertStyle: "important_first" };

export type SettingsStore = ReturnType<typeof createSettings>;

export const createSettings = (asUser: AsUser) => ({
  get: (userId: string) =>
    asUser(userId, async (query): Promise<Settings> => {
      const [row] = await query("select voice_replies, language, language_fixed, alert_style from users where id = $1", [userId]);
      return row ? { voiceReplies: row.voice_replies, language: row.language, languageFixed: row.language_fixed, alertStyle: row.alert_style } : DEFAULTS;
    }),

  change: (userId: string, changes: Partial<Settings>) =>
    asUser(userId, async (query) => {
      const { voiceReplies = null, language = null, languageFixed = null, alertStyle = null } = changes;
      await query(
        `update users set voice_replies = coalesce($2, voice_replies), language = coalesce($3, language), language_fixed = coalesce($4, language_fixed),
           alert_style = coalesce($5, alert_style)
         where id = $1`, [userId, voiceReplies, language, languageFixed, alertStyle]);
    }),
});
