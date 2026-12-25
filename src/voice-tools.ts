import { VOICE_REPLIES, type SettingsStore } from "./settings.ts";
import { defineTool, type Toolset } from "./tools.ts";

/** The agent looks for this name to know that the user asked to hear the reply. */
export const READ_ALOUD = "read_aloud";

const DESCRIPTIONS = { when_spoken: "after voice messages", always: "after every message", never: "only when asked" };

export function createVoiceTools(settings: SettingsStore): Toolset {
  return {
    definitions: [
      defineTool(READ_ALOUD, 'Also send your reply as audio. Use it when the user wants to hear something, such as "read it to me", "say it" or "bol ke sunao".'),
      defineTool("set_voice_replies", "Change when replies also come as audio from now on. Only when the user asks for a lasting change.", {
        when: { type: "string", enum: VOICE_REPLIES, description: "when_spoken: after voice messages, the default. always: after every message. never: only when asked." },
      }, ["when"]),
    ],
    async run(userId, name, { when }) {
      if (name === READ_ALOUD) return { note: "Your reply will also be sent as audio. Write everything the user should hear, in full. Don't mention the audio, and don't say you can't speak." };
      if (!VOICE_REPLIES.includes(when)) return { problem: `Use one of: ${VOICE_REPLIES.join(", ")}.` };
      await settings.change(userId, { voiceReplies: when });
      return { changed: `Audio replies now come ${DESCRIPTIONS[when as keyof typeof DESCRIPTIONS]}.` };
    },
    describe: async (userId) => `Audio replies: ${DESCRIPTIONS[(await settings.get(userId)).voiceReplies]}.`,
  };
}
