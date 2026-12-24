import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createAgent } from "../src/agent.ts";
import { createOutbox } from "../src/cards.ts";
import { createChatStore } from "../src/chat-store.ts";
import { createVault } from "../src/crypto.ts";
import { createGitHub, GitHubError } from "../src/github/api.ts";
import { relevantLog } from "../src/github/explain.ts";
import type { ChatMessage, ToolCall } from "../src/sarvam.ts";
import { parseIndiaTime } from "../src/time.ts";
import { ALICE, BOB, setupGitHub } from "./support.ts";

const settled = () => new Promise((resolve) => setTimeout(resolve, 200));

test("encrypted tokens can't be read with another key, for another user, or after a change", () => {
  const key = randomBytes(32).toString("base64");
  const sealed = createVault(key).seal(ALICE, "token");
  assert.equal(createVault(key).open(ALICE, sealed), "token");
  assert.throws(() => createVault(key).open(BOB, sealed));
  assert.throws(() => createVault(randomBytes(32).toString("base64")).open(ALICE, sealed));
  assert.throws(() => createVault(key).open(ALICE, `${sealed.slice(0, -4)}AAAA`));
  assert.throws(() => createVault("short"), /ENCRYPTION_KEY/);
});

test("signing in stores only encrypted tokens and never gives the code to the model", async () => {
  const answers = ["pending", "slower", { accessToken: "alice", refreshToken: "refresh-secret" }] as const;
  let polls = 0;
  const { connections, sent, asUser, tools, transaction } = await setupGitHub({
    start: async () => ({ deviceCode: "device", userCode: "ABCD-1234", url: "https://github.com/login/device", intervalMs: 1 }),
    poll: async () => answers[polls++]!,
  });
  await connections.disconnect(ALICE);
  // Asking only offers a button, however often the model asks. The tap creates the code.
  const results = [await tools.run(ALICE, "connect_github", {}), await tools.run(ALICE, "connect_github", {})];
  assert.doesNotMatch(JSON.stringify(results), /ABCD/);
  assert.equal(sent.length, 0);
  await connections.begin(ALICE);
  await settled();
  assert.match(sent[0]!.card.lines[0]!, /ABCD-1234/);
  assert.match(sent[1]!.card.title, /Connected to GitHub as alice/);
  const rows = await transaction((query) => query("select secret from connections where user_id = $1", [ALICE]));
  assert.doesNotMatch(rows[0].secret, /refresh|alice/);
  assert.deepEqual(await asUser(BOB, (query) => query("select 1 from connections where user_id = $1", [ALICE])), []);
});

test("an expired token is refreshed, and a dead refresh token asks the user to reconnect", async () => {
  const used: string[] = [];
  const { asUser, vault, tools, sent, transaction } = await setupGitHub({
    refresh: async (token) => {
      used.push(token);
      if (token === "dead") throw new GitHubError("auth", "bad_refresh_token");
      return { accessToken: "alice", refreshToken: "dead", expiresAt: 0 + 1 };
    },
  });
  await asUser(ALICE, (query) => query("update connections set secret = $2 where user_id = $1",
    [ALICE, vault.seal(ALICE, JSON.stringify({ accessToken: "old", refreshToken: "good", expiresAt: 1 }))]));
  assert.deepEqual((await tools.run(ALICE, "what_needs_me", {}) as any).waiting_for_your_review, []);
  assert.match((await tools.run(ALICE, "what_needs_me", {}) as any).problem, /sign in again/);
  assert.deepEqual(used, ["good", "dead"]);
  assert.match(sent[0]!.card.title, /sign in again/);
  assert.equal((await transaction((query) => query("select 1 from connections where broken"))).length, 1);
});

test("disconnecting deletes GitHub data for that user only", async () => {
  const { connections, run, transaction, github } = await setupGitHub();
  github.add("alice/my-app", 1, "Issue", "carol");
  for (const user of [ALICE, BOB]) await run("start_watching", { kind: "repo", repo: "my-app" }, user);
  await connections.disconnect(ALICE);
  for (const table of ["connections", "watches", "item_states"]) {
    assert.deepEqual(await transaction((query) => query(`select user_id from ${table}`)), [{ user_id: BOB }]);
  }
});

test("a user who blocks DMs is not messaged after 3 failures, until they write again", async () => {
  const { asUser } = await setupGitHub();
  let tries = 0;
  const outbox = createOutbox(asUser, async () => (tries++, "blocked"));
  await outbox.post(ALICE, { title: "hi", lines: [] });
  for (let i = 0; i < 5; i++) await outbox.flush(ALICE);
  assert.equal(tries, 3);
  await createChatStore(asUser).start(ALICE, 5);
  await outbox.flush(ALICE);
  assert.equal(tries, 4);
});

test("the agent runs tools as the user who asked, and stops after 6 steps", async () => {
  const { asUser, tools } = await setupGitHub();
  const call = (name: string, args: string): ToolCall => ({ id: "1", type: "function", function: { name, arguments: args } });
  const calls: ChatMessage[][] = [];
  const users: string[] = [];
  const agent = (next: (step: number) => ToolCall[]) => createAgent({
    store: createChatStore(asUser), dailyLimit: () => 5,
    tools: { ...tools, run: (userId, name, args) => (users.push(userId), tools.run(userId, name, args)) },
    chat: async (messages, options) => (calls.push([...messages]), { text: "done", toolCalls: options?.tools ? next(calls.length) : [] }),
  });
  assert.equal(await agent((step) => (step === 1 ? [call("list_watches", `{"user_id":"${BOB}"}`), call("nope", "{"), call("constructor", "{}")] : []))(ALICE, "list"), "done");
  assert.deepEqual(calls[1]!.slice(-4, -1).map((message) => JSON.parse(message.content)), [
    { watches: [], muted: [] }, { problem: "The arguments were not valid JSON." }, { problem: "There is no such tool." }]);
  assert.deepEqual([...new Set(users)], [ALICE]);
  calls.length = 0;
  await agent(() => [call("list_watches", "{}")])(ALICE, "loop");
  assert.equal(calls.length, 7);
});

test("GitHub errors are sorted by what to do next and never include the token", async () => {
  const cases: [number, Record<string, string>, string][] = [
    [401, {}, "auth"], [404, {}, "missing"], [403, {}, "missing"], [502, {}, "down"],
    [403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "9999999999" }, "rate"], [429, { "retry-after": "60" }, "rate"],
  ];
  for (const [status, headers, kind] of cases) {
    const fake = (async () => new Response("private", { status, headers })) as typeof fetch;
    await assert.rejects(createGitHub("secret-token", fake).rest("/user"), (error: GitHubError) =>
      error.kind === kind && !/secret-token|private/.test(error.message) && (kind !== "rate" || error.retryAt! > Date.now()));
  }
});

test("keeps the failed step's log and earlier failures, and reads times as India time", () => {
  const at = "2026-12-25T10:00:00.0000000Z ";
  const lines = [...Array(500).keys()].map((i) => `${at}\u001b[31mline ${i}\u001b[0m`);
  lines[100] = `${at}--- FAIL: TestLogin`;
  lines[300] = `${at}##[error]Process completed with exit code 1.`;
  const kept = relevantLog(lines.join("\n"));
  assert.match(kept, /^--- FAIL: TestLogin\nline 101\n\.\.\.\nline 261[\s\S]*line 299\n##\[error\]Process completed with exit code 1\.$/);
  assert.doesNotMatch(kept, /2026|\u001b/);
  assert.equal(parseIndiaTime("2026-12-26T09:00")?.toISOString(), "2026-12-26T03:30:00.000Z");
  assert.equal(parseIndiaTime("2026-12-26")?.toISOString(), "2026-12-26T03:30:00.000Z");
  assert.equal(parseIndiaTime("tomorrow"), undefined);
});
