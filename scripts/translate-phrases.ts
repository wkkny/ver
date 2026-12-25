// Translates Ver's own phrases into every language with Sarvam 105B, and saves them in locales/.
// Only missing phrases are translated, so hand-made corrections stay. Run it after changing PHRASES:
//   node --env-file=.env scripts/translate-phrases.ts
import { readFile, writeFile } from "node:fs/promises";
import { required } from "../src/config.ts";
import { describeLanguage, HINGLISH, LANGUAGES } from "../src/languages.ts";
import { PHRASES, placeholders } from "../src/phrases.ts";
import { createSarvam } from "../src/sarvam.ts";

const BATCH = 30;
const sarvam = createSarvam(required(process.env, "SARVAM_API_KEY"));

const instructions = (language: string) => `You translate the interface of Ver, a friendly Discord bot that reminds people about tasks and watches their GitHub.
Translate each English phrase into ${language}, the way a friend would say it in a chat app today. Avoid formal or literary words.
- Ver is the speaker ("I") and is female. Address the user politely, such as "aap" in Hindi.
- Short phrases are buttons or menu choices. Keep them short. "Done" is the button for "I finished this task". Where a sentence mentions that button, use its translation in quotes. "Mute", "Open" and "Explain" are buttons.
- Keep everything in braces, such as {when}, exactly as it is, and put it where the grammar needs it. {who} is a person, {item} is a PR or issue such as #42 "Fix login", {often} is a phrase such as "every hour".
- Keep these words in English, in Latin letters: GitHub, PR, issue, repo, review, merge, Ver, OK.
Answer with only a JSON object from each English phrase to its translation.`;

for (const tag of [...Object.keys(LANGUAGES).filter((code) => code !== "en-IN"), HINGLISH]) {
  const file = new URL(`../locales/${tag}.json`, import.meta.url);
  const saved: Record<string, string> = JSON.parse(await readFile(file, "utf8").catch(() => "{}"));
  const good = (phrase: string, text: unknown): text is string =>
    typeof text === "string" && Boolean(text.trim()) && String(placeholders(text)) === String(placeholders(phrase));
  for (let attempt = 0; attempt < 5; attempt++) {
    const missing = PHRASES.filter((phrase) => !good(phrase, saved[phrase]));
    if (!missing.length) break;
    const batches = Array.from({ length: Math.ceil(missing.length / BATCH) }, (_, i) => missing.slice(i * BATCH, (i + 1) * BATCH));
    await Promise.all(batches.map(async (batch) => {
      try {
        const body = await sarvam("/v2/chat/completions", {
          model: "sarvam-105b", max_tokens: 16_000, temperature: 0.2,
          messages: [{ role: "system", content: instructions(describeLanguage(tag)) }, { role: "user", content: JSON.stringify(batch) }],
        }, { timeoutMs: 240_000 });
        const result = JSON.parse(/\{[\s\S]*\}/.exec(body.choices[0].message.content)![0]);
        for (const phrase of batch) if (good(phrase, result[phrase])) saved[phrase] = result[phrase].trim();
      } catch (error) {
        console.error(tag, error instanceof Error ? error.message : error);
      }
    }));
  }
  const done = PHRASES.filter((phrase) => good(phrase, saved[phrase]));
  await writeFile(file, `${JSON.stringify(Object.fromEntries(done.map((phrase) => [phrase, saved[phrase]])), null, 2)}\n`);
  console.log(`${tag}: ${done.length} of ${PHRASES.length}`);
}
