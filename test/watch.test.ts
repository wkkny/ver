import assert from "node:assert/strict";
import { test } from "node:test";
import { createButtonHandler } from "../src/buttons.ts";
import { createChatStore } from "../src/chat-store.ts";
import { GitHubError } from "../src/github/api.ts";
import type { ChatMessage } from "../src/sarvam.ts";
import { ALICE, BOB, setupGitHub } from "./support.ts";

const REPO = "alice/my-app";
const text = (cards: { title: string; lines: string[] }[]) => cards.map((card) => [card.title, ...card.lines].join("\n")).join("\n---\n");

test("starting a watch confirms the repo and open PRs, and old changes cause no alert", async () => {
  const { github, run, check } = await setupGitHub();
  const pr = github.add(REPO, 1, "PullRequest", "alice", { mergeable: "CONFLICTING" });
  github.event(pr, "IssueComment", "bob");
  github.checks(pr, { test: "FAILURE" });
  github.add(REPO, 2, "PullRequest", "carol", { reviewers: ["alice"] });
  github.add(REPO, 3, "PullRequest", "carol");
  assert.deepEqual(await run("start_watching", { kind: "my_prs", repo: "my-app" }),
    { started: `PRs you opened or are asked to review in ${REPO}`, open_now: 2 });
  assert.deepEqual(await check(), []);
  assert.match((await run("start_watching", { kind: "my_prs", repo: "MY-APP" })).problem, /Already watching/);
});

test("a failed check is reported once per commit, after every check has finished, even across restarts", async () => {
  const { github, run, check, restart } = await setupGitHub();
  const pr = github.add(REPO, 42, "PullRequest", "alice", { title: "Fix *login*" });
  await run("start_watching", { kind: "my_prs", repo: "my-app" });
  github.checks(pr, { "unit-tests": "FAILURE", lint: "RUNNING" }, "sha2");
  assert.deepEqual(await check(), []);
  github.checks(pr, { "unit-tests": "FAILURE", lint: "SUCCESS" });
  const cards = await check();
  assert.equal(text(cards), '❌ Checks failed on #42 "Fix \\*login\\*"\n1 of 2 checks failed: `unit-tests`');
  assert.deepEqual(cards[0]!.buttons!.map((button) => button.label), ["Open", "Explain"]);
  assert.equal(cards[0]!.tone, "bad");
  restart();
  assert.deepEqual(await check(), []);
  github.checks(pr, { "unit-tests": "RUNNING", lint: "SUCCESS" });
  assert.deepEqual(await check(), []);
  github.checks(pr, { "unit-tests": "SUCCESS", lint: "SUCCESS" });
  assert.match(text(await check()), /^✅ Checks pass again on #42/);
  github.checks(pr, { "unit-tests": "FAILURE" }, "sha3");
  assert.match(text(await check()), /^❌/);
});

test("the user's own and bots' comments are silent, and several changes share one message", async () => {
  const { github, run, check } = await setupGitHub();
  const pr = github.add(REPO, 1, "PullRequest", "alice");
  await run("start_watching", { kind: "my_prs" });
  github.event(pr, "IssueComment", "alice");
  github.event(pr, "IssueComment", "review-app[bot]");
  assert.deepEqual(await check(), []);
  github.event(pr, "PullRequestReview", "bob", { verdict: "CHANGES_REQUESTED" });
  github.event(pr, "IssueComment", "bob");
  github.event(pr, "IssueComment", "carol");
  const cards = await check();
  assert.equal(cards.length, 1);
  assert.deepEqual(cards[0]!.lines, ["✋ bob asked for changes", "💬 2 new comments. From bob, carol"]);
  assert.deepEqual(await check(), []);
});

test("reports a review request, a conflict that is certain, and a merge", async () => {
  const { github, run, check } = await setupGitHub();
  const pr = github.add(REPO, 5, "PullRequest", "carol");
  await run("start_watching", { kind: "my_prs" });
  pr.reviewers.push("alice");
  github.event(pr, "ReviewRequestedEvent", "carol", { requestedReviewer: { login: "alice" } });
  assert.match(text(await check()), /^👀 Your review is needed on #5/);
  pr.mergeable = "UNKNOWN";
  assert.deepEqual(await check(), []);
  pr.mergeable = "CONFLICTING";
  assert.match(text(await check()), /^⚠️ Merge conflict on #5/);
  github.close(pr, "carol", "MergedEvent");
  github.event(pr, "ClosedEvent", "carol");
  assert.match(text(await check()), /^🎉 carol merged #5/);
  assert.deepEqual(await check(), []);
});

test("a watched repo reports new issues, assignment, closing and reopening", async () => {
  const { github, run, check } = await setupGitHub();
  await run("start_watching", { kind: "repo", repo: "my-app" });
  const issue = github.add(REPO, 18, "Issue", "carol");
  github.add(REPO, 19, "Issue", "alice");
  assert.equal(text(await check()), '🆕 New issue #18 "Title 18"\nOpened by carol');
  github.event(issue, "AssignedEvent", "carol", { assignee: { login: "alice" } });
  assert.match(text(await check()), /carol assigned you #18/);
  github.close(issue, "carol");
  assert.match(text(await check()), /carol closed #18/);
  issue.state = "OPEN";
  github.event(issue, "ReopenedEvent", "carol");
  assert.match(text(await check()), /carol reopened #18/);
});

test("a new PR is news in a watched repo, but not under a my-PRs watch or when the user opened it", async () => {
  const { github, run, check, sent } = await setupGitHub();
  await run("start_watching", { kind: "repo", repo: "my-app" });
  await run("start_watching", { kind: "my_prs" }, BOB);
  github.add(REPO, 7, "PullRequest", "carol");
  github.add(REPO, 8, "PullRequest", "alice");
  const forBob = github.add(REPO, 9, "PullRequest", "carol", { reviewers: ["bob"] });
  github.event(forBob, "ReviewRequestedEvent", "carol", { requestedReviewer: { login: "bob" } });
  await check();
  const titles = (id: string) => sent.filter(({ userId }) => userId === id).map(({ card }) => card.title).sort();
  assert.deepEqual(titles(ALICE), ['🆕 New PR #7 "Title 7"', '🆕 New PR #9 "Title 9"']);
  assert.deepEqual(titles(BOB), ['👀 Your review is needed on #9 "Title 9"']);
  assert.deepEqual(await check(), []);
});

test("a label watch reports only new issues with that label", async () => {
  const { github, run, check } = await setupGitHub();
  github.add(REPO, 1, "Issue", "carol", { labels: ["bug"] });
  assert.match((await run("start_watching", { kind: "label", repo: "my-app", label: "nope" })).problem, /no label/);
  await run("start_watching", { kind: "label", repo: "my-app", label: "bug" });
  const issue = github.add(REPO, 2, "Issue", "carol", { labels: ["bug"] });
  github.add(REPO, 3, "Issue", "carol");
  assert.match(text(await check()), /^🆕 New issue #2 "Title 2"\nOpened by carol$/);
  github.event(issue, "IssueComment", "carol");
  assert.deepEqual(await check(), []);
});

test("two watches on one item give one alert, and a single-item watch ends when it closes", async () => {
  const { github, run, check } = await setupGitHub();
  const issue = github.add(REPO, 18, "Issue", "carol");
  await run("start_watching", { kind: "repo", repo: "my-app" });
  await run("start_watching", { kind: "item", repo: "my-app", number: 18 });
  github.event(issue, "IssueComment", "carol");
  assert.equal((await check()).length, 1);
  github.close(issue, "alice");
  assert.equal(text(await check()), '#18 "Title 18" is closed\nI\'ve stopped watching it.');
  assert.equal((await run("list_watches")).result.watches.length, 1);
});

test("muted changes arrive as one summary when the mute ends", async () => {
  const { github, run, check, later } = await setupGitHub();
  const pr = github.add(REPO, 1, "PullRequest", "alice");
  await run("start_watching", { kind: "repo", repo: "my-app" });
  const until = new Date(Date.now() + 60 * 60_000).toISOString();
  assert.match(JSON.stringify(await run("mute_alerts", { repo: "my-app", until })), /"muted":"alice\/my-app"/);
  github.event(pr, "IssueComment", "bob");
  github.add(REPO, 2, "Issue", "carol");
  assert.deepEqual(await check(), []);
  later(2 * 60 * 60_000);
  const cards = await check();
  assert.equal(cards.length, 1);
  assert.match(text(cards), /while you had alerts muted[\s\S]*#2[\s\S]*New issue[\s\S]*#1[\s\S]*bob commented/);
  assert.deepEqual(await check(), []);
});

test("each user gets their own alert, and losing access stops alerts until it returns", async () => {
  const { github, run, check, sent } = await setupGitHub();
  const issue = github.add(REPO, 1, "Issue", "carol");
  for (const user of [ALICE, BOB]) await run("start_watching", { kind: "repo", repo: "my-app" }, user);
  github.event(issue, "IssueComment", "carol");
  await check();
  assert.deepEqual(sent.map(({ userId }) => userId), [ALICE, BOB]);
  github.access.set("bob", []);
  github.event(issue, "IssueComment", "carol");
  await check();
  assert.match(text(sent.filter(({ userId }) => userId === BOB).map(({ card }) => card)), /^I lost access/);
  github.event(issue, "IssueComment", "carol");
  await check();
  assert.deepEqual(sent.map(({ userId }) => userId), [ALICE]);
  github.access.set("bob", [REPO]);
  await check();
  assert.match(text(sent.map(({ card }) => card)), /2 new comments/);
});

test("an expired sign-in pauses alerts and says so once", async () => {
  const { github, run, check } = await setupGitHub();
  await run("start_watching", { kind: "my_prs" });
  github.failure = new GitHubError("auth", "HTTP 401");
  assert.match(text(await check()), /sign in again/);
  assert.deepEqual(await check(), []);
});

test("an outage is mentioned once, after 30 minutes, and nothing is missed", async () => {
  const { github, run, check, later } = await setupGitHub();
  const pr = github.add(REPO, 1, "PullRequest", "alice");
  await run("start_watching", { kind: "my_prs" });
  github.failure = new GitHubError("down", "HTTP 502");
  assert.deepEqual(await check(), []);
  github.event(pr, "IssueComment", "bob");
  later(31 * 60_000);
  assert.match(text(await check()), /can't reach GitHub/);
  later(16 * 60_000);
  assert.deepEqual(await check(), []);
  github.failure = undefined;
  later(16 * 60_000);
  assert.match(text(await check()), /bob commented/);
});

test("an unclear repo name offers the closest matches, and tapping one twice acts once", async () => {
  const kit = await setupGitHub();
  kit.github.access.set("alice", [REPO, "alice/my-api", "alice/website"]);
  const { sent, asUser } = kit;
  assert.match((await kit.run("start_watching", { kind: "repo", repo: "my-ap" })).not_started, /Buttons/);
  const { id, card } = sent[0]!;
  assert.equal(card.buttons!.length, 4);
  const results: (string | undefined)[] = [];
  const tap = createButtonHandler({
    ...kit, github: kit.tools, store: createChatStore(asUser), invited: new Set([ALICE, BOB]), dailyLimit: () => 5,
    chat: async () => ({ text: "", toolCalls: [] }), logError: assert.fail,
  });
  const press = (userId: string, index: number) =>
    tap({ userId, cardId: id, index, update: async (_, __, result) => void results.push(result), reply: async () => {} });
  await press(BOB, 0);
  assert.deepEqual(results, []);
  await press(ALICE, 0);
  await press(ALICE, 0);
  await press(ALICE, 1);
  assert.equal(results.length, 1);
  assert.match(results[0]!, /^Watching all PRs and issues in alice\/my-ap[pi]\. 0 open now\.$/);
  assert.equal((await kit.run("list_watches")).result.watches.length, 1);
});

test("Explain uses the log and the changes, and doesn't guess without a log", async () => {
  const kit = await setupGitHub();
  const pr = kit.github.add(REPO, 42, "PullRequest", "alice");
  await kit.run("start_watching", { kind: "my_prs" });
  const asked: ChatMessage[][] = [];
  const replies: string[] = [];
  const tap = createButtonHandler({
    ...kit, github: kit.tools, store: createChatStore(kit.asUser), invited: new Set([ALICE]), dailyLimit: () => 5, logError: assert.fail,
    chat: async (messages) => (asked.push(messages), { text: "session.ts throws", toolCalls: [] }),
  });
  for (const sha of ["sha2", "sha3"]) {
    kit.github.checks(pr, { test: "FAILURE" }, sha);
    await kit.check();
    await tap({ userId: ALICE, cardId: kit.sent[0]!.id, index: 1, update: async () => {}, reply: async (reply) => void replies.push(reply) });
    kit.github.logs.set(`/repos/${REPO}/actions/jobs/77/logs`, "2026-12-25T10:00:00.0000000Z ##[error]expected redirect");
  }
  assert.match(replies[0]!, /won't guess/);
  assert.equal(replies[1], "**Why checks failed on #42**\nsession.ts throws");
  assert.equal(asked.length, 1);
  assert.match(JSON.stringify(asked[0]), /expected redirect[\s\S]*session\.ts/);
});
