import assert from "node:assert/strict";
import { test } from "node:test";
import { createButtonHandler } from "../src/buttons.ts";
import { createChatStore } from "../src/chat-store.ts";
import { renderCard } from "../src/discord-cards.ts";
import { createGitHub, GitHubError } from "../src/github/api.ts";
import { draftCard, loadPullRequest, MAX_BODY } from "../src/github/drafts.ts";
import type { ChatMessage } from "../src/sarvam.ts";
import { createTidy } from "../src/tidy.ts";
import { ALICE, BOB, setupGitHub } from "./support.ts";

async function setup() {
  const asked: ChatMessage[][] = [];
  const kit = await setupGitHub({}, undefined, async (messages) => (asked.push(messages), { text: `Review ${asked.length}`, toolCalls: [] }));
  kit.github.add("alice/my-app", 42, "PullRequest", "bob", { reviewers: ["alice"] });
  kit.github.add("alice/my-app", 7, "PullRequest", "alice");
  kit.github.add("alice/my-app", 9, "Issue", "bob");
  const results: { text: string | undefined; labels: string[] }[] = [];
  const replies: string[] = [];
  const errors: unknown[] = [];
  let failUpdate = false;
  const handler = createButtonHandler({
    ...kit, github: kit.tools, store: createChatStore(kit.asUser), invited: new Set([ALICE, BOB]), dailyLimit: () => 9,
    chat: async () => assert.fail(), logError: (_, error) => void errors.push(error),
  });
  const tap = (index = 0, id = kit.sent.at(-1)!.id, userId = ALICE) => handler({
    userId, cardId: id, index, reply: async (text) => void replies.push(text),
    update: async (card, used, result) => {
      if (failUpdate) throw new Error("Discord is down");
      const message: any = JSON.parse(JSON.stringify(renderCard(id, card, used, result)));
      results.push({ text: result, labels: message.components.flatMap((row: any) => row.components.map((item: any) => item.label)) });
    },
  });
  const posted = async (body: any) => void assert.deepEqual(kit.github.posts.map((post) => post.body), body);
  return { ...kit, asked, results, replies, errors, tap, posted, card: () => kit.sent.at(-1)!.card, breakUpdates: () => void (failUpdate = true) };
}

test("a review is posted only after a tap, exactly as shown, and only once", async () => {
  const { run, card, tap, github, results, posted } = await setup();
  assert.match(JSON.stringify(await run("draft_review", { number: 42 })), /Nothing is on GitHub until/);
  assert.equal(card().title, "Post this review on #42?");
  assert.equal(card().quote, "Review 1");
  await posted([]);
  await Promise.all([tap(), tap()]);
  await tap();
  assert.deepEqual(github.posts, [{ login: "alice", path: "/repos/alice/my-app/pulls/42/reviews", body: { commit_id: "sha1", body: "Review 1", event: "COMMENT" } }]);
  assert.deepEqual(results, [{ text: "Posted on GitHub.", labels: ["Open"] }]);
});

test("nobody else can post a draft, and Discard ends it", async () => {
  const { run, tap, posted, results } = await setup();
  await run("draft_comment", { number: 9, body: "On it" });
  await tap(0, undefined, BOB);
  await tap(1);
  await tap(0);
  await posted([]);
  assert.deepEqual(results, [{ text: "Discarded. Nothing was posted.", labels: [] }]);
});

test("a changed draft builds on the last one and replaces it", async () => {
  const { run, sent, asked, tap, results, posted, asUser, card } = await setup();
  await run("draft_review", { number: 42, verdict: "approve" });
  await run("draft_review", { number: 42, wishes: "shorter" });
  assert.equal(JSON.parse(asked[1]![1]!.content as string).previous_draft, "Review 1");
  assert.equal(card().title, "Approve #42?"); // The verdict stays.
  const edits: unknown[] = [];
  await createTidy(asUser, async (_, messageId, __, ___, result) => void edits.push([messageId, result]), () => {})(ALICE);
  assert.deepEqual(edits, [["m1", "There's a newer draft, so nothing was posted."]]);
  await tap(0, sent[0]!.id);
  await posted([]);
  assert.match(results[0]!.text!, /newer draft/);
  await tap();
  await posted([{ commit_id: "sha1", body: "Review 2", event: "APPROVE" }]);
});

test("issue drafts are separate unless one replaces another", async () => {
  const { run, sent, tap, posted } = await setup();
  const { draft_id } = await run("draft_issue", { title: "Login fails", body: "It fails." });
  await run("draft_issue", { title: "Dark mode", body: "Add it." });
  await run("draft_issue", { title: "Login fails on phones", body: "It fails.", replaces: draft_id });
  for (const { id } of [...sent]) await tap(0, id);
  await posted([{ title: "Dark mode", body: "Add it." }, { title: "Login fails on phones", body: "It fails." }]);
});

test("a review of old commits and an expired draft are never posted", async () => {
  const { run, tap, github, posted, results, asUser } = await setup();
  await run("draft_review", { number: 42 });
  github.items.get("alice/my-app#42")!.headRefOid = "sha2";
  await tap();
  assert.match(results[0]!.text!, /new commits/);
  await run("draft_comment", { number: 9, body: "On it" });
  await asUser(ALICE, (query) => query(`update cards set card = jsonb_set(card, '{buttons,0,action,expires}', '"2026-01-01T00:00:00.000Z"') where user_id = $1`, [ALICE]));
  await tap();
  assert.match(results[1]!.text!, /expired/);
  await posted([]);
});

test("a refused post can be tried again, but an unclear one can't", async () => {
  const { run, tap, github, posted, results } = await setup();
  await run("draft_comment", { number: 9, body: "On it" });
  github.postFailure = new GitHubError("missing", "HTTP 403", undefined, 403);
  await tap();
  assert.match(results[0]!.text!, /write access/);
  assert.deepEqual(results[0]!.labels, ["Post comment", "Discard", "Open"]);
  github.postFailure = new GitHubError("down", "TimeoutError");
  await tap();
  assert.match(results[1]!.text!, /can't tell/);
  assert.deepEqual(results[1]!.labels, ["Open"]);
  github.postFailure = undefined;
  await tap();
  await posted([]);
});

test("a Discord error after posting never offers to post again", async () => {
  const { run, tap, github, breakUpdates, errors } = await setup();
  await run("draft_comment", { number: 9, body: "On it" });
  breakUpdates();
  await tap();
  await tap();
  assert.equal(github.posts.length, 1);
  assert.equal(errors.length, 1);
});

test("own PRs can't be approved, and closed, unknown or oversized ones get no draft", async () => {
  const { run, sent, github } = await setup();
  assert.match((await run("draft_review", { number: 7, verdict: "approve" })).problem, /own PR/);
  assert.match((await run("draft_comment", { number: 99, body: "Hi" })).problem, /no #99/);
  assert.match((await run("draft_comment", { number: 9, body: "x".repeat(MAX_BODY + 1) })).problem, /up to 3000/);
  github.close(github.items.get("alice/my-app#42")!, "bob");
  assert.match((await run("draft_review", { number: 42 })).problem, /closed/);
  assert.equal(sent.length, 0);
});

test("a review can be drafted from the list of waiting PRs", async () => {
  const { run, outbox, tap, card } = await setup();
  const { controls } = await run("what_needs_me");
  await outbox.post(ALICE, { title: "", lines: [], text: "x", ...controls });
  await tap(100);
  assert.equal(card().title, "Post this review on #42?");
});

test("the card shows the whole draft and never translates it", () => {
  const body = `Done\n${"x".repeat(MAX_BODY - 6)}!`;
  const card = draftCard({ kind: "issue", repo: "a/b", title: "t".repeat(200), body }, "k", { partial: true });
  for (const language of ["en-IN", "ta-IN"]) assert.ok(renderCard("1", card, [], "Posted on GitHub.", language).embeds![0]!.data.description!.includes(`\n\n${body}\n\n**`));
});

test("a long PR is cut, and says so", async () => {
  const files = [{ filename: "a.ts", status: "modified", patch: "x".repeat(9_000) }, { filename: "b.png", status: "added" }];
  const github: any = { rest: async (path: string) => (path.includes("/files") ? files : { title: "T", body: null, user: null, state: "open", head: { sha: "s" }, changed_files: 2 }) };
  const pr = await loadPullRequest(github, "a/b", 1);
  assert.equal(pr.partial, true);
  assert.ok(pr.changes.length < 8_200 && pr.changes.includes("b.png (added)\n(no text diff)"));
});

test("posts JSON as the user, and keeps the status of a refusal", async () => {
  let init: any;
  const answer = (status: number) => createGitHub("token", async (_, options) => ((init = options), new Response("{}", { status })));
  assert.deepEqual(await answer(201).post("/x", { a: 1 }), {});
  assert.deepEqual([init.method, init.body, init.headers.Authorization], ["POST", '{"a":1}', "Bearer token"]);
  await assert.rejects(answer(422).post("/x", {}), { status: 422 });
});
