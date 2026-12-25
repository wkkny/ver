/** The languages Ver answers in: English and the 10 Indian languages that Sarvam 105B, Mayura and Bulbul all support. */
export const LANGUAGES: Record<string, { name: string; script: string; voice: string }> = {
  "en-IN": { name: "English", script: "Latin", voice: "simran_enhi_companion" },
  "hi-IN": { name: "Hindi", script: "Devanagari", voice: "simran_enhi_companion" },
  "bn-IN": { name: "Bengali", script: "Bengali", voice: "roopa_bn_conversational" },
  "gu-IN": { name: "Gujarati", script: "Gujarati", voice: "pooja_gu_conversational" },
  "kn-IN": { name: "Kannada", script: "Kannada", voice: "chaitra_kn_conversation" },
  "ml-IN": { name: "Malayalam", script: "Malayalam", voice: "anagha_ml_companion" },
  "mr-IN": { name: "Marathi", script: "Devanagari", voice: "ishita_mr_conversational" },
  "od-IN": { name: "Odia", script: "Oriya", voice: "rashmita_or_companion" },
  "pa-IN": { name: "Punjabi", script: "Gurmukhi", voice: "harpreet_pa_narration" },
  "ta-IN": { name: "Tamil", script: "Tamil", voice: "nila_ta_customer" },
  "te-IN": { name: "Telugu", script: "Telugu", voice: "sravani_te_companion" },
};

export const ENGLISH = "en-IN";
/** Hindi in Latin letters. Other languages have such a tag too, such as "ta-Latn". */
export const HINGLISH = "hi-Latn";

export const isLatin = (tag: string) => tag === ENGLISH || tag.endsWith("-Latn");
/** The code Sarvam's APIs use, without the script. */
export const toCode = (tag: string) => tag.replace("-Latn", "-IN");
export const latinTag = (code: string) => (code === ENGLISH ? ENGLISH : code.replace("-IN", "-Latn"));
/** Every tag a user can choose. */
export const TAGS = Object.keys(LANGUAGES).flatMap((code) => (code === ENGLISH ? [code] : [code, latinTag(code)]));

export function describeLanguage(tag: string): string {
  if (tag === HINGLISH) return "Hinglish, which is Hindi in Latin letters";
  const { name } = LANGUAGES[toCode(tag)]!;
  return tag === ENGLISH ? name : isLatin(tag) ? `${name} in Latin letters` : `${name}, in its own script`;
}

const count = (text: string, script: string) => text.match(new RegExp(`\\p{Script=${script}}`, "gu"))?.length ?? 0;
export const usesScript = (text: string, tag: string) => count(text, LANGUAGES[toCode(tag)]!.script) > 0;

/** The language whose script the text uses most, apart from Latin. Devanagari counts as Hindi, though it may be Marathi. */
export function languageOfScript(text: string): string | undefined {
  const [code, letters] = Object.entries(LANGUAGES).filter(([code]) => code !== ENGLISH)
    .map(([code, { script }]) => [code, count(text, script)] as const).sort((a, b) => b[1] - a[1])[0]!;
  return letters ? code : undefined;
}
