import { describeLanguage, ENGLISH, LANGUAGES, TAGS } from "./languages.ts";
import type { SettingsStore } from "./settings.ts";
import { defineTool, type Toolset } from "./tools.ts";
import type { Translator } from "./translate.ts";

/** Everything Sarvam Translate can write: Ver's own languages, and the rest of India's 22 scheduled languages. */
const DRAFT_LANGUAGES: Record<string, string> = {
  ...Object.fromEntries(Object.entries(LANGUAGES).map(([code, { name }]) => [name, code])),
  Assamese: "as-IN", Bodo: "brx-IN", Dogri: "doi-IN", Kashmiri: "ks-IN", Konkani: "kok-IN", Maithili: "mai-IN",
  Manipuri: "mni-IN", Nepali: "ne-IN", Sanskrit: "sa-IN", Santali: "sat-IN", Sindhi: "sd-IN", Urdu: "ur-IN",
};
const MATCH = "match_me";
const names = Object.keys(DRAFT_LANGUAGES);
const MAX_TEXT = 4_000;

export function createLanguageTools(settings: SettingsStore, translator: Translator): Toolset {
  return {
    definitions: [
      defineTool("translate_text", "Translate text for the user to read or send to someone, such as a message to a landlord, a notice or an email.", {
        text: { type: "string", description: "The full text to translate. Write it first if the user only described it." },
        from: { type: "string", enum: names, description: "The language `text` is in" },
        to: { type: "string", enum: names },
      }, ["text", "from", "to"]),
      defineTool("set_language", "Change the language of all of Ver's replies and cards from now on. Only when the user asks for a lasting change.", {
        language: { type: "string", enum: [MATCH, ...TAGS], description: `${MATCH}: follow the language of each message, the default. Tags ending in -Latn are in Latin letters: hi-Latn is Hinglish.` },
      }, ["language"]),
    ],
    async run(userId, name, args) {
      if (name === "translate_text") {
        const [from, to] = [DRAFT_LANGUAGES[args.from], DRAFT_LANGUAGES[args.to]];
        const text = String(args.text ?? "").trim();
        if (!from || !to || from === to) return { problem: "Ask which language to translate to." };
        if (!text || text.length > MAX_TEXT) return { problem: `Text can be up to ${MAX_TEXT} characters.` };
        return { translation: await translator.toDraft(text, from, to), note: "Give this translation unchanged in a ``` block, so the user can copy it." };
      }
      if (args.language === MATCH) {
        await settings.change(userId, { languageFixed: false });
        return { changed: "Replies follow the language of each message." };
      }
      if (!TAGS.includes(args.language)) return { problem: "Ver can't reply in that language. translate_text supports more languages." };
      await settings.change(userId, { language: args.language, languageFixed: true });
      return { changed: `All replies are now in ${describeLanguage(args.language)}. Write this reply in it too.` };
    },
    async describe(userId) {
      const { language, languageFixed } = await settings.get(userId);
      return languageFixed ? `The user chose to always get replies in ${describeLanguage(language ?? ENGLISH)}.` : "";
    },
  };
}
