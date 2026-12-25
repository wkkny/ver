import { SarvamError, type SarvamRequest } from "./sarvam.ts";
import { isLatin, latinTag, LANGUAGES, languageOfScript, toCode, ENGLISH, HINGLISH, usesScript } from "./languages.ts";
import type { SettingsStore } from "./settings.ts";
import { splitMessage } from "./text.ts";

export type Translator = ReturnType<typeof createTranslator>;

/** Sarvam's text APIs: which language something is in, and the same words in another language or script. */
export function createTranslator(request: SarvamRequest) {
  /** Translates each line on its own, because the models join lines together. Code blocks stay as they are. */
  async function eachLine(text: string, limit: number, change: (line: string) => Promise<string>): Promise<string> {
    let inCode = false;
    return (await Promise.all(text.split("\n").map(async (line) => {
      const fence = line.trimStart().startsWith("```");
      if (fence) inCode = !inCode;
      if (fence || inCode || !/\p{L}/u.test(line)) return line;
      const [, start, words] = /^(\s*(?:[-*•>]\s+|\d+\.\s+)?)(.*)$/s.exec(line)!;
      return start + (await Promise.all(splitMessage(words!, limit).map(change))).join(" ");
    }))).join("\n");
  }
  const text = (result: any, field: string): string => {
    if (typeof result?.[field] !== "string" || !result[field].trim()) throw new SarvamError(`No ${field}`);
    return result[field].trim();
  };

  return {
    /** Returns a tag such as "ta-IN" or "ta-Latn", or undefined if it isn't one of Ver's languages. */
    async identify(input: string): Promise<string | undefined> {
      const { language_code: code, script_code: script } = (await request("/text-lid", { input: input.slice(0, 1000) }, { timeoutMs: 5_000 })) ?? {};
      if (!Object.hasOwn(LANGUAGES, code ?? "")) return undefined;
      return script === "Latn" ? latinTag(code) : code;
    },

    /** Rewrites a chat reply the way people talk, with Mayura. */
    toChat: (input: string, tag: string) =>
      eachLine(input, 1000, async (line) => text(await request("/translate", {
        model: "mayura:v1", mode: "modern-colloquial", input: line, source_language_code: "auto", target_language_code: toCode(tag),
        speaker_gender: "Female", ...(isLatin(tag) && tag !== ENGLISH && { output_script: "roman" }),
      }), "translated_text")),

    /** Translates carefully, for text the user will send to someone, with Sarvam Translate. Takes any of its 23 languages. */
    toDraft: (input: string, from: string, to: string) =>
      eachLine(input, 2000, async (line) => text(await request("/translate", {
        model: "sarvam-translate:v1", mode: "formal", input: line, source_language_code: from, target_language_code: to,
      }), "translated_text")),

    /** Writes the same words in the language's own script, or in Latin letters. */
    toScript: (input: string, code: string, latin: boolean) =>
      eachLine(input, 1000, async (line) => text(await request("/transliterate", {
        input: line, source_language_code: code, target_language_code: latin ? ENGLISH : code,
      }), "transliterated_text")),
  };
}

/** Names, links and code say nothing about the language a user writes in. */
const withoutNames = (text: string) => text.replace(/```[\s\S]*?(```|$)|`[^`]*`|https?:\/\/\S+|[\w.-]+\/[\w.-]+|[#@]\w+/g, " ");
const countWords = (text: string) => text.match(/\p{L}+/gu)?.length ?? 0;

const HINDI_WORDS = /\b(hai|hain|nahi|nahin|kar|karo|karna|diya|gaya|gayi|kya|aap|tum|tumhar[aie]|mera|mere|meri|aur|abhi|ko|ki|ke|ka|mein|raha|rahi|bhi)\b/i;
const ASKS_FOR_LANGUAGE = new RegExp(`translat|\\b(hinglish|language|bhasha|${Object.values(LANGUAGES).map(({ name }) => name).join("|")})\\b`, "i");

export type Languages = ReturnType<typeof createLanguages>;

/** Decides which language each user gets, and makes sure replies are really in it. */
export function createLanguages(translator: Translator, settings: SettingsStore, logError: (what: string, error: unknown) => void) {
  async function detect(text: string, saved: string | null): Promise<string | undefined> {
    const words = withoutNames(text);
    const byScript = languageOfScript(words);
    if (byScript && LANGUAGES[byScript]!.script !== "Devanagari") return byScript;
    // "ok", "hi" and "done" are used in every language, so they don't change it.
    if (!byScript && countWords(words) < 3) return saved ?? undefined;
    const found = await translator.identify(words.trim()).catch((error) => void logError("language", error));
    return found ?? byScript ?? saved ?? undefined;
  }

  return {
    /** Chooses the language for a reply and remembers it. `heard` is what speech recognition detected. */
    async choose(userId: string, text: string, heard?: string): Promise<string> {
      const { language: saved, languageFixed } = await settings.get(userId);
      if (languageFixed && saved) return saved;
      let language: string | undefined;
      if (heard && Object.hasOwn(LANGUAGES, heard)) {
        // Speech has no script. Someone who types Hinglish also reads it, so they keep getting it when they speak Hindi.
        language = saved && toCode(saved) === heard ? saved : heard;
      } else language = await detect(text, saved);
      if (language && language !== saved) await settings.change(userId, { language });
      return language ?? ENGLISH;
    },

    /** Fixes a reply that came out in the wrong language or script. The model does that now and then. */
    async fix(reply: string, language: string, request: string): Promise<string> {
      // A reply can hold a draft in another language, because the user asked for one.
      if (!reply.trim() || reply.includes("```") || ASKS_FOR_LANGUAGE.test(request)) return reply;
      const words = withoutNames(reply);
      try {
        if (!isLatin(language)) return usesScript(words, language) || countWords(words) < 3 ? reply : await translator.toChat(reply, language);
        const other = languageOfScript(words);
        if (other) return other === toCode(language) ? await translator.toScript(reply, other, true) : await translator.toChat(reply, language);
        const hindi = HINDI_WORDS.test(words);
        if (language === ENGLISH && hindi && (await translator.identify(words)) === HINGLISH) return await translator.toChat(reply, ENGLISH);
        if (language === HINGLISH && !hindi && countWords(words) > 3 && (await translator.identify(words)) === ENGLISH) return await translator.toChat(reply, HINGLISH);
      } catch (error) {
        logError("translate", error);
      }
      return reply;
    },
  };
}
