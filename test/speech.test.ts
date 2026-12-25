import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatStore } from "../src/chat-store.ts";
import { createListener, PROBLEMS } from "../src/listen.ts";
import { createSarvam, SarvamError } from "../src/sarvam.ts";
import { createTranscriber } from "../src/speech-to-text.ts";
import { ALICE, openTestDatabase } from "./support.ts";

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
