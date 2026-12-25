import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgent } from "../src/agent.ts";
import { createChatStore } from "../src/chat-store.ts";
import { renderCard } from "../src/discord-cards.ts";
import { createLanguageTools } from "../src/language-tools.ts";
import { HINGLISH, LANGUAGES, usesScript } from "../src/languages.ts";
import { loadLocale, localize, localizeCard, PHRASES, placeholders } from "../src/phrases.ts";
import { createdCard } from "../src/reminders/reminders.ts";
import { createSettings } from "../src/settings.ts";
import { createLanguages, createTranslator } from "../src/translate.ts";
import { ALICE, openTestDatabase } from "./support.ts";

const TRANSLATED = [...Object.keys(LANGUAGES).filter((code) => code !== "en-IN"), HINGLISH];

/** A stand-in for Sarvam's text APIs. `identified` is what /text-lid answers. */
async function setup() {
  const { asUser } = await openTestDatabase();
  await createChatStore(asUser).ensureUser(ALICE);
  const calls: { path: string; body: any }[] = [];
  const state = { identified: ["en-IN", "Latn"], down: false };
  const translator = createTranslator(async (path, body: any) => {
    calls.push({ path, body });
    if (state.down) throw new Error("down");
    if (path === "/text-lid") return { language_code: state.identified[0], script_code: state.identified[1] };
    if (path === "/transliterate") return { transliterated_text: `roman(${body.input})` };
    return { translated_text: `${body.target_language_code}(${body.input})` };
  });
  const settings = createSettings(asUser);
  const errors: unknown[] = [];
  const languages = createLanguages(translator, settings, (_, error) => void errors.push(error));
  return { asUser, calls, state, translator, settings, languages, errors };
}

test("every phrase is translated into every language, with its placeholders", () => {
  assert.equal(TRANSLATED.length, 11); // 10 Indian languages, and Hinglish.
  for (const tag of TRANSLATED) {
    const locale = loadLocale(tag)!;
    for (const phrase of PHRASES) {
      assert.ok(locale[phrase], `${tag} is missing "${phrase}". Run scripts/translate-phrases.ts.`);
      assert.deepEqual(placeholders(locale[phrase]), placeholders(phrase), `${tag}: ${phrase}`);
    }
  }
});

test("translations use their own script, and the hint names the button as it is shown", () => {
  for (const tag of TRANSLATED) {
    const locale = loadLocale(tag)!;
    assert.ok(locale["If you don't tap Done, I'll remind you {often}."]!.includes(locale.Done!), tag);
    for (const [phrase, text] of Object.entries(locale)) {
      const others = new Set(Object.values(LANGUAGES).map(({ script }) => script).filter((script) => script !== "Latin" && script !== (tag === HINGLISH ? "" : LANGUAGES[tag]!.script)));
      for (const script of others) assert.ok(!new RegExp(`\\p{Script=${script}}`, "u").test(text), `${tag}: ${phrase} has ${script}`);
    }
  }
});

test("a reminder card is translated, except for the user's own words", () => {
  const at = new Date("2026-12-26T03:30:00Z");
  const card = createdCard({ id: "1", text: "Pay the bill. Done", firstAt: at, dueAt: at, nextAt: at, repeat: "daily", followUp: { minutes: 60, times: 3 }, sent: 0, sentAt: null }, true);
  for (const tag of TRANSLATED.filter((tag) => tag !== HINGLISH)) {
    const { title, lines, buttons, menus } = localizeCard(card, tag);
    assert.equal(lines[0], "**Pay the bill. Done**");
    for (const text of [title, lines[1]!, lines[2]!, buttons![0]!.label, menus![0]!.placeholder, menus![0]!.options[0]!.label]) assert.ok(usesScript(text, tag), `${tag}: ${text}`);
    assert.ok(!/tap|remind you|every|Sat|Dec/.test(lines.slice(1).join()), `${tag}: ${lines}`);
    assert.match(lines[1]!, /26 .*9:00 am/);
  }
  assert.equal(localizeCard(card, "en-IN"), card);
  assert.equal(localizeCard(card, "ta-Latn"), card);
});

test("GitHub alerts and results are translated around names and titles", () => {
  const show = (text: string) => localize(text, "hi-IN");
  const same = (text: string, ...kept: string[]) => {
    const shown = show(text);
    assert.notEqual(shown, text);
    assert.ok(usesScript(shown, "hi-IN"), shown);
    for (const part of kept) assert.ok(shown.includes(part), `${shown} lost ${part}`);
  };
  same('✅ bob approved #4 "Done"', "✅", "bob", '#4 "Done"');
  same("❌ Checks failed. 1 of 2 checks failed: `unit-tests`", "❌", "1", "2", "`unit-tests`");
  same('PRs you opened or are asked to review in all connected repos');
  same("Watching all PRs and issues in alice/my-app. 3 open now.", "alice/my-app", "3");
  same("alice/my-app muted until Sat, 26 Dec, 9:00 am.", "alice/my-app", "26");
  same("Done! 🎉", "🎉");
  same("You've used all 50 of today's messages. The count resets at midnight, India time.", "50");
  for (const own of ["Buy milk", "I finished the report today.", "", "```\nDone\n```x"]) assert.equal(localize(own, "en-IN"), own);
  assert.equal(show("Buy milk"), "Buy milk");
  assert.ok(usesScript(JSON.stringify(renderCard("1", { title: "Reminder set", lines: [] }, [], "Stopped watching.", "ta-IN")), "ta-IN"));
});

test("follows the user's language, and short words don't change it", async () => {
  const { languages, state, calls, settings } = await setup();
  assert.equal(await languages.choose(ALICE, "hi"), "en-IN");
  assert.equal(calls.length, 0);
  assert.equal(await languages.choose(ALICE, "நாளை phone செய்ய நினைவூட்டு"), "ta-IN");
  assert.equal(await languages.choose(ALICE, "ok"), "ta-IN");
  state.identified = ["hi-IN", "Latn"];
  assert.equal(await languages.choose(ALICE, "kal bill ka reminder laga do"), "hi-Latn");
  assert.equal(await languages.choose(ALICE, "watch wkkny/ver PRs #42"), "hi-Latn");
  assert.equal(await languages.choose(ALICE, "कल याद दिलाना", "hi-IN"), "hi-Latn"); // Speaking doesn't change the script they read.
  state.identified = ["mr-IN", "Deva"];
  assert.equal(await languages.choose(ALICE, "मला उद्या आठवण करून दे"), "mr-IN");
  assert.equal((await settings.get(ALICE)).language, "mr-IN");
  assert.equal(await languages.choose(ALICE, "bonjour", "ur-IN"), "mr-IN");
});

test("still answers when language detection is down", async () => {
  const { languages, state, errors } = await setup();
  state.down = true;
  assert.equal(await languages.choose(ALICE, "remind me to call mom"), "en-IN");
  assert.equal(await languages.choose(ALICE, "मुझे कल याद दिलाना"), "hi-IN");
  assert.equal(await languages.fix("Reminder set for tomorrow", "ta-IN", "x"), "Reminder set for tomorrow");
  assert.equal(errors.length, 3);
});

test("a reply in the wrong language or script is translated, and a right one costs nothing", async () => {
  const { languages, state, calls } = await setup();
  assert.equal(await languages.fix("நாளை reminder வரும்", "ta-IN", "x"), "நாளை reminder வரும்");
  assert.equal(await languages.fix("Your reminder is set.", "en-IN", "x"), "Your reminder is set.");
  assert.equal(calls.length, 0);
  assert.equal(await languages.fix("Two tasks left:\n- Pay the bill\n- Call mom", "ta-IN", "x"), "ta-IN(Two tasks left:)\n- ta-IN(Pay the bill)\n- ta-IN(Call mom)");
  assert.equal(await languages.fix("कल याद दिलाऊँगी", "hi-Latn", "x"), "roman(कल याद दिलाऊँगी)");
  state.identified = ["hi-IN", "Latn"];
  assert.equal(await languages.fix("Aapka reminder delete kar diya hai", "en-IN", "delete it"), "en-IN(Aapka reminder delete kar diya hai)");
  assert.equal(await languages.fix("Aapka reminder delete kar diya hai", "en-IN", "write it in Hinglish"), "Aapka reminder delete kar diya hai");
});

test("a chosen language sticks until the user goes back, and drafts can use more languages", async () => {
  const { settings, translator, languages, calls } = await setup();
  const tools = createLanguageTools(settings, translator);
  const run = (name: string, args: object): Promise<any> => tools.run(ALICE, name, args) as Promise<any>;
  await run("set_language", { language: "ta-IN" });
  assert.equal(await languages.choose(ALICE, "what are my reminders today"), "ta-IN");
  assert.match(await tools.describe(ALICE), /Tamil/);
  await run("set_language", { language: "match_me" });
  assert.equal(await languages.choose(ALICE, "what are my reminders today"), "en-IN");
  assert.match((await run("set_language", { language: "fr-FR" })).problem, /can't reply/);
  assert.equal((await run("translate_text", { text: "Hello", from: "English", to: "Urdu" })).translation, "ur-IN(Hello)");
  assert.equal(calls.at(-1)!.body.model, "sarvam-translate:v1");
  assert.match((await run("translate_text", { text: "Hello", from: "English", to: "Klingon" })).problem, /which language/);
});

test("the model is told the language, and a change applies to the same reply", async () => {
  const { asUser, settings, translator, languages } = await setup();
  const asked: string[] = [];
  let step = 0;
  const answer = createAgent({
    store: createChatStore(asUser), dailyLimit: () => 9, languages, tools: createLanguageTools(settings, translator),
    chat: async (messages) => {
      asked.push(messages.at(-1)!.content);
      return step++ ? { text: "சரி", toolCalls: [] } : { text: "", toolCalls: [{ id: "1", type: "function", function: { name: "set_language", arguments: '{"language":"ta-IN"}' } }] };
    },
  });
  assert.equal(await answer(ALICE, "always answer me in Tamil"), "சரி");
  assert.match(asked[0]!, /in English/);
  assert.match(asked[1]!, /in Tamil, in its own script/);
});
