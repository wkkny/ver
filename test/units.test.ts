import assert from "node:assert/strict";
import { test } from "node:test";
import { loadInvited, required } from "../src/config.ts";
import { createSarvam, createSarvamChat, SarvamError } from "../src/sarvam.ts";
import { splitMessage, toDiscordMarkdown } from "../src/text.ts";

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

test("a long code block stays a code block in every message", () => {
  const code = Array.from({ length: 30 }, (_, i) => `  line ${i}`).join("\n");
  const parts = splitMessage(`Here:\n\`\`\`ts\n${code}\n\`\`\`\nDone`, 100);
  assert.ok(parts.length > 2);
  for (const part of parts) {
    assert.ok(part.length <= 100);
    assert.equal(part.match(/```/g)!.length % 2, 0);
  }
  for (let i = 0; i < 30; i++) assert.ok(parts.some((part) => part.includes(`\n  line ${i}\n`)));
});

test("a code block that can't be split at a line still ends", () => {
  const parts = splitMessage(`\`\`\`\n${"x".repeat(500)}\n\`\`\``, 100);
  assert.equal(parts.join("").replace(/[^x]/g, "").length, 500);
  assert.ok(parts.every((part) => part.length <= 100));
});

test("rewrites Markdown that Discord can't show, and leaves code alone", () => {
  assert.equal(toDiscordMarkdown("#### Plan **A**\n---\n| PR | Status |\n|---|:--:|\n| #1 | failing |\n| #2 | |\n\nEnd<br>now ![x](https://a.b/c.png)"),
    "**Plan A**\n- **#1** · Status: failing\n- **#2**\n\nEnd\nnow [x](https://a.b/c.png)");
  const code = "```\n# comment\n---\n\n\n\n| a | b |\n|---|---|\n```";
  assert.equal(toDiscordMarkdown(code), code);
  assert.equal(toDiscordMarkdown("- one\n- two\n\n1. three"), "- one\n- two\n\n1. three");
});

test("Sarvam errors never include the key or response text", async () => {
  const reply = (body: string, status: number) => (async () => new Response(body, { status })) as typeof fetch;
  for (const fake of [reply("private", 402), reply("not json", 200), reply('{"choices":[]}', 200)]) {
    await assert.rejects(createSarvamChat(createSarvam("secret-key", fake))([]), (error: Error) =>
      error instanceof SarvamError && !/secret-key|private|not json/.test(error.message));
  }
});

test("a tool call written into a reply never reaches the user", async () => {
  const content = 'Sure:\n<|tool_calls_section_begin|><|tool_call_begin|>functions.x:0{"a":1}<|tool_call_end|>';
  const chat = createSarvamChat(async () => ({ choices: [{ message: { content } }] }));
  assert.equal((await chat([])).text, "Sure:");
});

test("config needs every key and valid IDs", () => {
  const env = { OWNER_DISCORD_ID: "111111111111111111" };
  assert.deepEqual([...loadInvited({ ...env, INVITED_DISCORD_IDS: "222222222222222222, " })],
    ["111111111111111111", "222222222222222222"]);
  assert.throws(() => loadInvited({ OWNER_DISCORD_ID: "kenny" }), /user IDs/);
  assert.throws(() => required({ SARVAM_API_KEY: " " }, "SARVAM_API_KEY"), /SARVAM_API_KEY/);
});

test("a tool call written into the reply still runs, and never reaches the user", async () => {
  let content = 'Great, marking both.\n\n<function=finish_reminders>{"ids":["1","2"]}</function>';
  const chat = createSarvamChat(async () => ({ choices: [{ message: { content } }] }));
  const tools = [{ type: "function" as const, function: { name: "finish_reminders", description: "", parameters: {} } }];
  const reply = await chat([], { tools });
  assert.equal(reply.text, "Great, marking both.");
  assert.deepEqual(reply.toolCalls.map((call) => call.function), [{ name: "finish_reminders", arguments: '{"ids":["1","2"]}' }]);
  assert.deepEqual((await chat([])).toolCalls, []);
  content = "Hi <function=unknown>{}";
  assert.deepEqual(await chat([], { tools }), { text: "Hi", toolCalls: [] });
});
