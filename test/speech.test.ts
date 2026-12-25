import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatStore } from "../src/chat-store.ts";
import { createListener, PROBLEMS } from "../src/listen.ts";
import { createSarvam, SarvamError } from "../src/sarvam.ts";
import { createTranscriber } from "../src/speech-to-text.ts";
import { createSettings } from "../src/settings.ts";
import { createSpeaker, measure, toSpokenText } from "../src/text-to-speech.ts";
import { createVoiceTools } from "../src/voice-tools.ts";
import { ALICE, BOB, openTestDatabase } from "./support.ts";

const audio = new Blob(["sound"], { type: "audio/ogg" });

/** A stand-in for Sarvam. `quick` is the answer for short audio and `states` are the batch job's states, in order. */
function setup({ quick = Response.json({ transcript: " hi ", language_code: "en-IN" }), states = ["Running", "Completed"] } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const path = url.replace("https://api.sarvam.ai/speech-to-text", "");
    if (path === "") return quick;
    if (path === "/job/v1") return Response.json({ job_id: "job" });
    if (path === "/job/v1/upload-files") return Response.json({ upload_urls: { audio: { file_url: "https://storage.test/in" } } });
    if (path === "/job/v1/job/start") return Response.json({});
    if (path === "/job/v1/job/status") return Response.json({ job_state: states.shift(), job_details: [{ outputs: [{ file_name: "0.json" }] }] });
    if (path === "/job/v1/download-files") return Response.json({ download_urls: { "0.json": { file_url: "https://storage.test/out" } } });
    if (url === "https://storage.test/in") return new Response();
    if (url === "https://storage.test/out") return Response.json({ transcript: "a long story", language_code: "ta-IN" });
    return new Response(null, { status: 404 });
  }) as typeof fetch;
  let time = 0;
  const transcribe = createTranscriber(createSarvam("secret-key", fetchFn), { fetchFn, wait: async (ms) => void (time += ms), now: () => time });
  return { transcribe, calls };
}

test("short audio is transcribed in one request, in any language", async () => {
  const { transcribe, calls } = setup();
  assert.deepEqual(await transcribe(audio, 5), { text: "hi", language: "en-IN" });
  assert.equal(calls.length, 1);
  const form = calls[0]!.init.body as FormData;
  assert.deepEqual([form.get("model"), form.get("mode"), form.get("language_code")], ["saaras:v4", "codemix", "unknown"]);
  assert.equal(await (form.get("file") as File).text(), "sound");
  assert.equal(new Headers(calls[0]!.init.headers).get("content-type"), null); // fetch adds the form's boundary.
});

test("long audio uses a batch job, and storage never gets the key", async () => {
  const { transcribe, calls } = setup();
  assert.deepEqual(await transcribe(audio, 90), { text: "a long story", language: "ta-IN" });
  assert.ok(!calls.some(({ url }) => url.endsWith("/speech-to-text")));
  const stored = calls.filter(({ url }) => url.startsWith("https://storage.test"));
  assert.equal(stored.length, 2);
  for (const { init } of stored) assert.ok(!new Headers(init.headers).has("api-subscription-key"));
});

test("audio of unknown length that is too long moves to a batch job", async () => {
  const { transcribe } = setup({ quick: new Response("{}", { status: 400 }) });
  assert.equal((await transcribe(audio)).text, "a long story");
  await assert.rejects(setup({ quick: new Response("{}", { status: 402 }) }).transcribe(audio), SarvamError);
});

test("a batch job that fails or never ends is an error", async () => {
  await assert.rejects(setup({ states: ["Failed"] }).transcribe(audio, 90), /Failed/);
  await assert.rejects(setup({ states: Array(100).fill("Running") }).transcribe(audio, 90), /too long/);
});

test("listening checks the length and the daily limit before it costs anything", async () => {
  const store = createChatStore((await openTestDatabase()).asUser);
  let heard = "hello";
  let used = 0;
  const listen = createListener({
    store, dailyLimit: () => 1,
    transcribe: async (blob) => (used++, assert.equal(blob.type, "audio/ogg"), { text: heard }),
    fetchFn: (async () => new Response("sound")) as typeof fetch,
  });
  const voice = { url: "https://cdn.discordapp.com/a", type: "audio/ogg; codecs=opus", bytes: 5, seconds: 2 };
  assert.deepEqual(await listen(ALICE, voice), { text: "hello" });
  heard = "";
  assert.deepEqual(await listen(ALICE, voice), { problem: PROBLEMS.silent });
  assert.deepEqual(await listen(ALICE, { ...voice, seconds: 700 }), { problem: PROBLEMS.tooLong });
  assert.equal(used, 2);
  await store.start(ALICE, 1);
  assert.match(((await listen(ALICE, voice)) as { problem: string }).problem, /all 1 of today's messages/);
  assert.equal(used, 2);
});

/** A tiny Ogg file: a page with the two header packets, then one with the sound. */
function ogg(packets: number[], samples: number) {
  const page = (sizes: number[], position: number) => {
    const segments = sizes.flatMap((size) => [...Array(Math.floor(size / 255)).fill(255), size % 255]);
    const header = Buffer.alloc(27);
    header.write("OggS");
    header.writeBigInt64LE(BigInt(position), 6);
    header[26] = segments.length;
    return Buffer.concat([header, Buffer.from(segments), Buffer.alloc(sizes.reduce((a, b) => a + b, 0))]);
  };
  return Buffer.concat([page([19, 60], 0), page(packets, samples)]);
}

test("measures a voice note for Discord", () => {
  const { seconds, waveform } = measure(ogg([100, 300, 200], 96_000));
  assert.equal(seconds, 2);
  assert.deepEqual([...Buffer.from(waveform, "base64")], [0, 255, 128]);
  assert.equal(Buffer.from(measure(ogg(Array(200).fill(100), 48_000)).waveform, "base64").length, 200);
  assert.throws(() => measure(Buffer.from("not audio")), SarvamError);
});

test("speaks each language with its own voice, in the format Discord plays", async () => {
  const bodies: any[] = [];
  const speak = createSpeaker(async (path, body) => (assert.equal(path, "/text-to-speech"), bodies.push(body), { audios: [ogg([10], 48_000).toString("base64")] }), async (text, code) => `${code} ${text}`);
  for (const text of ["Done!", "कल 9 बजे bill का reminder", "நாளை phone செய்", "ପଠାନ୍ତୁ"]) assert.equal((await speak(text)).seconds, 1);
  assert.deepEqual(bodies.map((body) => body.language_code), ["en-IN", "hi-IN", "ta-IN", "od-IN"]);
  bodies.length = 0;
  for (const [text, language] of [["उद्या bill भर", "mr-IN"], ["Kal bill bharna", "hi-Latn"], ["Naalai phone sei", "ta-Latn"], ["நாளை", "en-IN"]] as const) await speak(text, language);
  assert.deepEqual(bodies.map((body) => body.language_code), ["mr-IN", "hi-IN", "ta-IN", "ta-IN"]);
  assert.deepEqual(bodies.map((body) => body.text), ["उद्या bill भर.", "Kal bill bharna.", "ta-IN Naalai phone sei.", "நாளை."]);
  assert.deepEqual([bodies[0].model, bodies[0].output_audio_codec, bodies[0].speech_sample_rate], ["bulbul:v4-flash", "opus", "48000"]);
  await assert.rejects(speak("```\ncode\n```"), SarvamError);
});

test("reads out words, not symbols, links or code", () => {
  assert.equal(toSpokenText("**Two** things 🎉:\n- [#42 Fix login](https://a.b/42)\n- run `pnpm test`\n```\nx = 1\n```\nOK?"),
    "Two things :\n42 Fix login.\nrun pnpm test.\nOK?");
  const long = toSpokenText("One sentence here. ".repeat(300));
  assert.ok(long.length <= 2_400 && long.endsWith("here."));
});

test("a user can change when replies are spoken, and only their own", async () => {
  const { asUser } = await openTestDatabase();
  const settings = createSettings(asUser);
  const tools = createVoiceTools(settings);
  for (const id of [ALICE, BOB]) await createChatStore(asUser).ensureUser(id);
  assert.match(((await tools.run(ALICE, "set_voice_replies", { when: "loudly" })) as any).problem, /Use one of/);
  await tools.run(ALICE, "set_voice_replies", { when: "never" });
  assert.deepEqual([(await settings.get(ALICE)).voiceReplies, (await settings.get(BOB)).voiceReplies], ["never", "when_spoken"]);
  assert.match(await tools.describe(ALICE), /only when asked/);
});
