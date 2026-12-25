import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatWithBackup, createSarvam, createSarvamChat, SarvamError, type Chat } from "../src/sarvam.ts";

function setup(main: () => Error | string) {
  const used: string[] = [];
  const logged: string[] = [];
  let time = 0;
  const reply = (name: string, text: string) => (used.push(name), { text, toolCalls: [] });
  const chat = createChatWithBackup(
    async () => {
      const outcome = main();
      if (typeof outcome === "string") return reply("main", outcome);
      used.push("main failed");
      throw outcome;
    },
    async () => reply("backup", "hello from the backup"),
    (what) => logged.push(what), () => time,
  );
  return { chat, used, logged, pass: (ms: number) => void (time += ms) };
}

test("the backup model stays out of it while the main one works", async () => {
  const { chat, used, logged } = setup(() => "hi");
  assert.equal((await chat([])).text, "hi");
  assert.deepEqual([used, logged], [["main"], []]);
});

test("in an outage the backup answers, and the main model rests for a minute", async () => {
  for (const error of [new SarvamError("HTTP 503", 503), new SarvamError("HTTP 429", 429), new SarvamError("Request failed: TimeoutError")]) {
    let down = true;
    const { chat, used, logged, pass } = setup(() => (down ? error : "back"));
    assert.equal((await chat([])).text, "hello from the backup");
    await chat([]);
    assert.deepEqual([used, logged], [["main failed", "backup", "backup"], ["backup model"]]);
    down = false;
    pass(61_000);
    assert.equal((await chat([])).text, "back");
  }
});

test("one empty or refused reply doesn't rest the main model", async () => {
  for (const error of [new SarvamError("Empty reply"), new SarvamError("HTTP 400", 400)]) {
    const { chat, used } = setup(() => error);
    await chat([]);
    await chat([]);
    assert.deepEqual(used, ["main failed", "backup", "main failed", "backup"]);
  }
});

test("a wrong key, no credits or a cancelled request doesn't try the backup", async () => {
  for (const status of [401, 402, 403]) {
    const { chat, used } = setup(() => new SarvamError(`HTTP ${status}`, status));
    await assert.rejects(chat([]), SarvamError);
    assert.deepEqual(used, ["main failed"]);
  }
  const { chat, used } = setup(() => new SarvamError("Request failed: AbortError"));
  await assert.rejects(chat([], { signal: AbortSignal.abort() }), SarvamError);
  assert.deepEqual(used, ["main failed"]);
});

test("both models get the same messages and tools", async () => {
  const bodies: any[] = [];
  const request = createSarvam("key", (async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    bodies.push(body);
    return body.model === "sarvam-105b" ? new Response("{}", { status: 500 }) : Response.json({ choices: [{ message: { content: "ok" } }] });
  }) as typeof fetch);
  const chat: Chat = createChatWithBackup(createSarvamChat(request), createSarvamChat(request, { model: "gemma4" }), () => {});
  const tools = [{ type: "function" as const, function: { name: "x", description: "", parameters: {} } }];
  assert.equal((await chat([{ role: "user", content: "hi" }], { tools })).text, "ok");
  const [{ model: first, ...main }, { model: second, ...backup }] = bodies;
  assert.deepEqual([first, second], ["sarvam-105b", "gemma4"]);
  assert.deepEqual(main, backup);
});
