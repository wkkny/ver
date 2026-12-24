import assert from "node:assert/strict";
import { test } from "node:test";
import { createAgent } from "../src/agent.ts";
import { loadConfig } from "../src/config.ts";
import { createSarvamChat, SarvamError, type ChatMessage } from "../src/sarvam.ts";
import { splitMessage } from "../src/text.ts";

test("splits a 5,000-character reply without losing or breaking words", () => {
  const text = Array.from({ length: 900 }, (_, i) => `word${i}`).join(" ").slice(0, 5000);
  const parts = splitMessage(text);
  assert.ok(parts.length > 1 && parts.every((part) => part.length <= 2000));
  assert.equal(parts.join(" "), text);
});

test("prefers paragraph breaks and copes with text that has no spaces", () => {
  assert.deepEqual(splitMessage("one two\n\nthree four", 12), ["one two", "three four"]);
  assert.deepEqual(splitMessage("abcdefgh", 3), ["abc", "def", "gh"]);
});

test("keeps each user's conversation separate", async () => {
  const calls: ChatMessage[][] = [];
  const answer = createAgent(async (messages) => (calls.push(messages), "ok"));
  await answer("alice", "my secret");
  await answer("bob", "hello");
  await answer("alice", "again");
  assert.doesNotMatch(JSON.stringify(calls[1]), /my secret/);
  assert.match(JSON.stringify(calls[2]), /my secret/);
});

test("a failed request is not added to the conversation", async () => {
  const calls: ChatMessage[][] = [];
  const answer = createAgent(async (messages) => {
    calls.push(messages);
    if (calls.length === 1) throw new SarvamError("down");
    return "ok";
  });
  await assert.rejects(answer("alice", "lost"));
  await answer("alice", "next");
  assert.doesNotMatch(JSON.stringify(calls[1]), /lost/);
});

test("Sarvam errors never include the key or response text", async () => {
  const reply = (body: string, status: number) => (async () => new Response(body, { status })) as typeof fetch;
  for (const fake of [reply("private", 402), reply("not json", 200), reply('{"choices":[]}', 200)]) {
    await assert.rejects(createSarvamChat("secret-key", fake)([]), (error: Error) =>
      error instanceof SarvamError && !/secret-key|private|not json/.test(error.message));
  }
});

test("config needs every key and valid IDs", () => {
  const env = { DISCORD_BOT_TOKEN: "t", SARVAM_API_KEY: "k", OWNER_DISCORD_ID: "111111111111111111" };
  assert.deepEqual([...loadConfig({ ...env, INVITED_DISCORD_IDS: "222222222222222222, " }).invited],
    ["111111111111111111", "222222222222222222"]);
  assert.throws(() => loadConfig({ ...env, SARVAM_API_KEY: "" }), /SARVAM_API_KEY/);
  assert.throws(() => loadConfig({ ...env, OWNER_DISCORD_ID: "kenny" }), /user IDs/);
});
