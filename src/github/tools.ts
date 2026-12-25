import type { Button, Card, Outbox } from "../cards.ts";
import type { AsUser } from "../db.ts";
import type { KeyedQueue } from "../queue.ts";
import { defineTool as define, ResultWithControls, type Toolset } from "../tools.ts";
import type { Chat, ToolDefinition } from "../sarvam.ts";
import { inIndia, parseIndiaTime } from "../time.ts";
import { GitHubError, type GitHub } from "./api.ts";
import type { Connections } from "./connection.ts";
import { draftCard, draftKey, EXPIRED, latestDraft, loadPullRequest, MAX_BODY, MAX_TITLE, newIssueKey, postDraft, REPLACED, writeReview, type PostAction, type PostResult, type Verdict } from "./drafts.ts";
import { loadEvidence, NO_LOG } from "./explain.ts";
import { listRepos, loadItems, refKey, search } from "./items.ts";
import { describeWatch, loadMutes, loadWatches, mute, sameRepo, startWatch, stopWatches, unmute, type WatchKind, type WatchRequest } from "./watches.ts";

const repo = { type: "string", description: "Repo name as the user wrote it, such as my-app or owner/my-app. Leave out if they didn't name one." };
const number = { type: "integer", description: "PR or issue number" };

export const GITHUB_TOOLS: ToolDefinition[] = [
  define("connect_github", "Send a button to connect GitHub, reconnect it, or choose which repos Ver can see."),
  define("disconnect_github", "Send a button that disconnects GitHub and deletes its data."),
  define("start_watching", "Start alerts for GitHub changes. Only use this when the user asks to watch something.", {
    kind: {
      type: "string", enum: ["my_prs", "repo", "item", "label"],
      description: "my_prs: PRs the user opened or must review. repo: every PR and issue in one repo. item: one PR or issue. label: new issues with a label.",
    },
    repo, number, label: { type: "string", description: "Only for kind label" },
  }, ["kind"]),
  define("list_watches", "List what is being watched and what is muted, with watch IDs."),
  define("stop_watching", "Stop watches. Get the IDs from list_watches first.", {
    ids: { type: "array", items: { type: "string" }, description: "Watch IDs from list_watches" },
  }, ["ids"]),
  define("mute_alerts", "Hold back GitHub alerts until a time. Leave out repo and number to mute everything.", {
    repo, number,
    until: { type: "string", description: "India time as YYYY-MM-DDTHH:MM. Use 09:00 if the user names only a day." },
  }, ["until"]),
  define("unmute_alerts", "End mutes now. Leave out repo and number to unmute everything.", { repo, number }),
  define("what_needs_me", "List GitHub work waiting for the user now: PRs to review, their own PRs with problems, and issues assigned to them.", { repo }),
  define("read_failed_checks", "Get the log and code changes for failed checks on a PR, to explain why they failed.", { repo, number }, ["number"]),
  define("draft_review", "Read a PR and write a review of it. The user gets a card with the review and posts it with one tap. Use it again to change the draft.", {
    repo, number,
    verdict: { type: "string", enum: ["comment", "approve", "request_changes"], description: "Only use approve or request_changes if the user said so. Leave out when only changing the text of a draft." },
    wishes: { type: "string", description: "What the user wants in the review, or wants changed in the last draft" },
  }, ["number"]),
  define("draft_issue", "Write a new GitHub issue. The user gets a card with it and creates it with one tap. Only use facts the user gave. If they named no repo, still call it without one: the result says whether to ask.", {
    repo,
    title: { type: "string", description: "Short and specific. Translate it to English, even if the user wrote in another language, unless they ask for another one." },
    body: { type: "string", description: "The issue in Markdown, in English like the title. Say only what the user said is wrong or wanted, in one or two sentences if that is all they said. Never add effects, steps, versions or causes they didn't mention." },
    replaces: { type: "string", description: "When changing an issue draft, the draft ID it replaces" },
  }, ["title", "body"]),
  define("draft_comment", "Write a comment on a PR or issue. The user gets a card with it and posts it with one tap. Use it again to change the draft.", {
    repo, number, body: { type: "string", description: "What the user wants to say, and nothing more. Translate it to English, unless they ask for another language." },
  }, ["number", "body"]),
];

const DRAFT_SENT = "A card with the whole draft and a button to post it was sent. Nothing is on GitHub until the user taps it. Tell them it's ready in one short sentence, and don't repeat the draft.";

type Options = {
  asUser: AsUser;
  connections: Connections;
  outbox: Outbox;
  exclusive: KeyedQueue;
  /** Writes PR reviews. */
  chat: Chat;
};

type Args = Record<string, any>;
const NOT_CONNECTED = new ResultWithControls(
  { problem: "GitHub isn't connected. Say so in one sentence. A Connect GitHub button is added to your reply." },
  { buttons: [{ label: "Connect GitHub", style: "main", action: { type: "connect" } }] },
);

export function createGitHubTools({ asUser, connections, outbox, exclusive, chat }: Options) {
  /** Finds the repo the user meant. With no exact match, returns the closest names. */
  function matchRepo(name: string, repos: string[]): { repo: string } | { closest: string[] } {
    const wanted = name.toLowerCase().trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "");
    const exact = repos.filter((full) => full.toLowerCase() === wanted || full.toLowerCase().split("/")[1] === wanted);
    if (exact.length === 1) return { repo: exact[0]! };
    if (exact.length) return { closest: exact.slice(0, 4) };
    const short = wanted.split("/").at(-1)!;
    const closest = repos
      .map((full) => ({ full, distance: distance(short, full.toLowerCase().split("/")[1]!) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 4);
    return { closest: closest.map(({ full }) => full) };
  }

  async function watch(userId: string, github: GitHub, request: WatchRequest, repos: string[]) {
    const result = await startWatch(asUser, github, userId, request, new Set(repos));
    if ("problem" in result) return result;
    return { started: describeWatch(result.watch), open_now: result.open, ...(result.item && { title: result.item.title }) };
  }

  /** Without a name, the only connected repo is meant. */
  async function findRepo(github: GitHub, name: unknown): Promise<{ repo: string } | { problem: string; repos: string[] }> {
    const repos = await listRepos(github);
    const match = name ? matchRepo(String(name), repos) : repos.length === 1 ? { repo: repos[0]! } : { closest: repos.slice(0, 10) };
    return "repo" in match ? match : { problem: "Ask which repo.", repos: match.closest };
  }

  async function prepareReview(userId: string, github: GitHub, login: string, repo: string, number: number, wanted?: Verdict, wishes?: string) {
    const pr = await loadPullRequest(github, repo, number);
    if (!pr.open) return { problem: `#${number} is closed.` };
    const key = draftKey("review", repo, number);
    const last = wishes ? (await latestDraft(asUser, userId, key))?.draft : undefined;
    const previous = last?.kind === "review" && last.sha === pr.sha ? last : undefined; // New commits need a new review.
    const verdict = wanted ?? previous?.verdict ?? "comment";
    if (verdict !== "comment" && pr.author.toLowerCase() === login.toLowerCase()) return { problem: "GitHub doesn't let people approve or ask for changes on their own PR. Offer a review that only comments." };
    const body = await writeReview(chat, pr, verdict, wishes, previous?.body);
    await outbox.post(userId, draftCard({ kind: "review", repo, number, body, verdict, sha: pr.sha }, key, { about: pr.title.slice(0, 200), partial: pr.partial }));
    return { drafted: `review of ${repo}#${number}`, verdict, note: DRAFT_SENT };
  }

  const tools: Record<string, (userId: string, args: Args) => Promise<unknown>> = {
    // A new sign-in cancels the last code, and the model may call this twice. So only a tap starts one.
    connect_github: async (userId) => (await connections.get(userId).catch(() => undefined)) ? connections.begin(userId) : NOT_CONNECTED,

    async disconnect_github(userId) {
      if (!(await connections.status(userId))) return { problem: "GitHub isn't connected." };
      await outbox.post(userId, {
        title: "Disconnect GitHub?",
        lines: ["This deletes your GitHub sign-in, watches and alerts from Ver."],
        buttons: [{ label: "Disconnect", action: { type: "disconnect" } }],
      });
      return "A confirmation button was sent. Nothing is disconnected until the user taps it.";
    },

    async start_watching(userId, args) {
      const connection = await connections.get(userId);
      if (!connection) return NOT_CONNECTED;
      const kind = args.kind as WatchKind;
      if (!["my_prs", "repo", "item", "label"].includes(kind)) return { problem: "Unknown kind." };
      if (kind === "item" && !toNumber(args.number)) return { problem: "Ask which PR or issue number." };
      if (kind === "label" && !args.label) return { problem: "Ask which label." };
      const repos = await listRepos(connection.github);
      if (!repos.length) return { problem: "Ver can't see any repos yet. Use connect_github to send the button for choosing them." };
      const request: WatchRequest = {
        kind, repo: null,
        ...(kind === "item" && { number: toNumber(args.number)! }),
        ...(kind === "label" && { label: String(args.label) }),
      };
      if (!args.repo && kind !== "my_prs") {
        if (repos.length > 1) return { problem: "Ask which repo.", repos: repos.slice(0, 10) };
        request.repo = repos[0]!;
      }
      if (args.repo) {
        const match = matchRepo(String(args.repo), repos);
        if ("closest" in match) {
          const card: Card = {
            title: "Which repo did you mean?",
            lines: ["If it isn't here, give me access to it on GitHub first."],
            pickOne: true,
            buttons: [
              ...match.closest.slice(0, 3).map((full) => ({ label: full.slice(0, 80), action: { type: "watch" as const, request: { ...request, repo: full } } })),
              { label: "Choose repos", url: connections.installUrl },
            ],
          };
          await outbox.post(userId, card);
          return { not_started: `No single repo matches "${args.repo}". Buttons with the closest matches were sent. Tell the user to pick one.` };
        }
        request.repo = match.repo;
      }
      return watch(userId, connection.github, request, repos);
    },

    async list_watches(userId) {
      const { watches, mutes } = await asUser(userId, async (query) => ({
        watches: await loadWatches(query, userId),
        mutes: (await loadMutes(query, userId)).filter((entry) => entry.until > new Date()),
      }));
      const result = {
        watches: watches.map((entry) => ({ id: entry.id, watching: describeWatch(entry), ...(entry.paused && { paused: "Ver can't see this repo" }) })),
        muted: mutes.map((entry) => ({ what: (entry.repo || "everything") + (entry.number ? `#${entry.number}` : ""), until: inIndia(entry.until) })),
      };
      if (!watches.length) return result;
      return new ResultWithControls(result, {
        ...(mutes.length && { buttons: [{ label: "Unmute all", action: { type: "unmute" as const, repo: null, number: 0 } }] }),
        menus: [{ placeholder: "Stop watching", options: watches.map((entry) => ({ label: describeWatch(entry), action: { type: "stop_watch" as const, id: entry.id } })) }],
      });
    },

    async stop_watching(userId, args) {
      const watches = await asUser(userId, (query) => loadWatches(query, userId));
      const ids = new Set([args.ids].flat().map(String));
      const chosen = watches.filter((entry) => ids.has(entry.id));
      if (!chosen.length) return { problem: "No watch has that ID. Nothing was stopped.", watches: watches.map((entry) => ({ id: entry.id, watching: describeWatch(entry) })) };
      await stopWatches(asUser, userId, chosen.map((entry) => entry.id));
      return { stopped: chosen.map(describeWatch), still_watching: watches.filter((entry) => !chosen.includes(entry)).map(describeWatch) };
    },

    async mute_alerts(userId, args) {
      const until = parseIndiaTime(String(args.until ?? ""));
      if (!until || until <= new Date()) return { problem: "That time isn't valid or has passed. Ask until when." };
      if (until.getTime() > Date.now() + 90 * 86_400_000) return { problem: "Alerts can be muted for up to 90 days." };
      const target = await findMuteTarget(userId, args);
      if ("problem" in target) return target;
      await mute(asUser, userId, target.repo, target.number, until);
      return new ResultWithControls(
        { muted: (target.repo || "everything") + (target.number ? `#${target.number}` : ""), until: inIndia(until) },
        { buttons: [{ label: "Unmute", action: { type: "unmute", repo: target.repo, number: target.number } }] },
      );
    },

    async unmute_alerts(userId, args) {
      const target = args.repo ? await findMuteTarget(userId, args) : { repo: null, number: 0 };
      if ("problem" in target) return target;
      const ended = await unmute(asUser, userId, target.repo, toNumber(args.number));
      return ended.length ? "Unmuted. A summary of anything held back arrives within about a minute." : { problem: "Nothing there was muted." };
    },

    async what_needs_me(userId, args) {
      const connection = await connections.get(userId);
      if (!connection) return NOT_CONNECTED;
      const { github } = connection;
      const repos = await listRepos(github);
      let scope = "";
      if (args.repo) {
        const match = matchRepo(String(args.repo), repos);
        if ("closest" in match) return { problem: "No single repo matches that name.", closest: match.closest };
        scope = ` repo:${match.repo}`;
      }
      const [reviews, mine, assigned] = await Promise.all(["is:pr review-requested:@me", "is:pr author:@me", "is:issue assignee:@me"].map((text) =>
        search(github, `is:open archived:false ${text}${scope}`, new Set(repos))));
      const items = await loadItems(github, [...reviews!.slice(0, 15), ...mine!.slice(0, 20), ...assigned!.slice(0, 15)]);
      const show = (refs: typeof mine, about: (item: any) => string[] = () => []) =>
        refs!.map((ref) => items.get(refKey(ref))).filter((item) => item !== undefined)
          .map((item) => ({ item: `${item.repo}#${item.number}`, title: item.title, url: item.url, notes: about(item) }));
      const myPRs = show(mine, (item) => [
        ...(item.checks?.failed.length ? ["checks failed"] : []),
        ...(item.conflict ? ["merge conflict"] : []),
        ...(item.changesRequested ? ["changes requested"] : []),
      ]);
      const failing = mine!.map((ref) => items.get(refKey(ref))).filter((item) => item?.sha && item.checks?.failed.length);
      const toReview = show(reviews).slice(0, 4).map(({ item, url }): Button => ({ label: `Review #${item.split("#")[1]}`, url }));
      const reviewable = reviews!.map((ref) => items.get(refKey(ref))).filter((item) => item !== undefined);
      const result = {
        waiting_for_your_review: show(reviews),
        your_prs_with_problems: myPRs.filter((pr) => pr.notes.length),
        your_other_open_prs: myPRs.filter((pr) => !pr.notes.length),
        issues_assigned_to_you: show(assigned),
      };
      if (!failing.length && !toReview.length) return result;
      return new ResultWithControls(result, {
        ...(toReview.length && { buttons: toReview }),
        menus: [
          ...(reviewable.length ? [{
            placeholder: "Draft a review",
            options: reviewable.map((item) => ({
              label: `#${item.number} ${item.title}`, description: item.repo, action: { type: "draft_review" as const, repo: item.repo, number: item.number },
            })),
          }] : []),
          ...(failing.length ? [{
            placeholder: "Explain failed checks",
            options: failing.map((item) => ({
              label: `#${item!.number} ${item!.title}`, description: item!.repo,
              action: { type: "explain" as const, repo: item!.repo, number: item!.number, sha: item!.sha!, checks: item!.checks!.failed.slice(0, 5) },
            })),
          }] : []),
        ],
      });
    },

    async read_failed_checks(userId, args) {
      const connection = await connections.get(userId);
      if (!connection) return NOT_CONNECTED;
      const repos = await listRepos(connection.github);
      const pr = toNumber(args.number);
      if (!pr) return { problem: "Ask which PR number." };
      const match = args.repo ? matchRepo(String(args.repo), repos) : repos.length === 1 ? { repo: repos[0]! } : { closest: repos.slice(0, 10) };
      if ("closest" in match) return { problem: "Ask which repo.", repos: match.closest };
      const item = (await loadItems(connection.github, [{ repo: match.repo, number: pr }])).get(refKey({ repo: match.repo, number: pr }));
      if (item?.type !== "pr") return { problem: `There is no PR #${pr} in ${match.repo}.` };
      if (!item.checks) return { title: item.title, checks: "Still running, or this PR has none." };
      if (!item.checks.failed.length) return { title: item.title, checks: "All passed." };
      const evidence = await loadEvidence(connection.github, match.repo, pr, item.checks.failed);
      return { title: item.title, failed: item.checks.failed.map((check) => check.name), ...(evidence ?? { problem: NO_LOG }) };
    },

    async draft_review(userId, args) {
      const connection = await connections.get(userId);
      if (!connection) return NOT_CONNECTED;
      const pr = toNumber(args.number);
      if (!pr) return { problem: "Ask which PR number." };
      const found = await findRepo(connection.github, args.repo);
      if ("problem" in found) return found;
      const verdict = ["comment", "approve", "request_changes"].includes(args.verdict) ? args.verdict as Verdict : undefined;
      return prepareReview(userId, connection.github, connection.login, found.repo, pr, verdict, args.wishes ? String(args.wishes) : undefined);
    },

    async draft_issue(userId, args) {
      const connection = await connections.get(userId);
      if (!connection) return NOT_CONNECTED;
      const title = String(args.title ?? "").trim();
      const body = String(args.body ?? "").trim();
      if (!title || title.length > MAX_TITLE || body.length > MAX_BODY) return { problem: `Use a title of up to ${MAX_TITLE} characters and a body of up to ${MAX_BODY}.` };
      const found = await findRepo(connection.github, args.repo);
      if ("problem" in found) return found;
      const replaced = args.replaces ? await latestDraft(asUser, userId, String(args.replaces)) : undefined;
      const key = replaced?.key ?? newIssueKey();
      await outbox.post(userId, draftCard({ kind: "issue", repo: found.repo, title, body }, key));
      return { draft_id: key, drafted: `issue in ${found.repo}`, note: DRAFT_SENT };
    },

    async draft_comment(userId, args) {
      const connection = await connections.get(userId);
      if (!connection) return NOT_CONNECTED;
      const wanted = toNumber(args.number);
      const body = String(args.body ?? "").trim();
      if (!wanted) return { problem: "Ask which PR or issue number." };
      if (!body || body.length > MAX_BODY) return { problem: `Use a comment of up to ${MAX_BODY} characters.` };
      const found = await findRepo(connection.github, args.repo);
      if ("problem" in found) return found;
      const ref = { repo: found.repo, number: wanted };
      const item = (await loadItems(connection.github, [ref])).get(refKey(ref));
      if (!item) return { problem: `There is no #${wanted} in ${found.repo}.` };
      await outbox.post(userId, draftCard({ kind: "comment", ...ref, body }, draftKey("comment", found.repo, wanted), { about: item.title.slice(0, 200) }));
      return { drafted: `comment on ${found.repo}#${wanted}`, note: DRAFT_SENT };
    },
  };

  /** Mutes only make sense for something watched, so names are matched against watched repos. */
  async function findMuteTarget(userId: string, args: Args): Promise<{ repo: string; number: number } | { problem: string; repos?: string[] }> {
    const wanted = toNumber(args.number) ?? 0;
    const { watched, seen } = await asUser(userId, async (query) => ({
      watched: await loadWatches(query, userId),
      seen: await query("select distinct repo from item_states where user_id = $1", [userId]),
    }));
    if (!watched.length) return { problem: "Nothing is being watched." };
    const repos = [...new Set([...watched.flatMap((entry) => entry.repo ?? []), ...seen.map((row) => row.repo)])];
    if (!args.repo) {
      if (!wanted) return { repo: "", number: 0 };
      return repos.length === 1 ? { repo: repos[0]!, number: wanted } : { problem: "Ask which repo.", repos };
    }
    const match = matchRepo(String(args.repo), repos);
    return "repo" in match ? { repo: match.repo, number: wanted } : { problem: "That repo isn't being watched.", repos };
  }

  return {
    definitions: GITHUB_TOOLS,

    async run(userId: string, name: string, args: Args): Promise<unknown> {
      const tool = Object.hasOwn(tools, name) ? tools[name] : undefined;
      if (!tool) return { problem: "There is no such tool." };
      return exclusive(userId, async () => {
        try {
          return await tool(userId, args);
        } catch (error) {
          if (!(error instanceof GitHubError)) throw error;
          if (error.kind === "auth") {
            await connections.markBroken(userId);
            return { problem: "GitHub needs the user to sign in again. A Reconnect button was sent." };
          }
          return {
            problem: error.kind === "rate" ? "GitHub is limiting requests. Try again in a few minutes."
              : error.kind === "missing" ? "GitHub says that doesn't exist, or Ver has no access to it." : "GitHub isn't responding. Try again in a minute.",
          };
        }
      });
    },

    async suggest(userId: string, reply: string) {
      if (!/github/i.test(reply) || (await connections.status(userId))) return undefined;
      return NOT_CONNECTED.controls;
    },

    /** Runs a watch the user picked with a button. */
    startPicked: (userId: string, request: WatchRequest) =>
      exclusive(userId, async () => {
        const connection = await connections.get(userId);
        if (!connection) return { problem: "GitHub isn't connected any more." };
        const repos = await listRepos(connection.github);
        if (!repos.some((name) => sameRepo(name, request.repo))) return { problem: "I can't see that repo any more." };
        return watch(userId, connection.github, request, repos);
      }),

    /** Posts a draft after the user tapped its button. */
    post: (userId: string, { key, expires, draft }: PostAction): Promise<PostResult> =>
      exclusive(userId, async () => {
        if (new Date(expires) <= new Date()) return { text: EXPIRED, closed: true };
        if ((await latestDraft(asUser, userId, key))?.expires !== expires) return { text: REPLACED, closed: true };
        try {
          const connection = await connections.get(userId);
          if (!connection) return { text: "GitHub needs you to sign in again.", closed: false };
          return await postDraft(connection.github, draft);
        } catch (error) {
          if (!(error instanceof GitHubError)) throw error;
          if (error.kind === "auth") {
            await connections.markBroken(userId);
            return { text: "GitHub needs you to sign in again.", closed: false };
          }
          return { text: "That didn't work. Try again in a minute.", closed: false };
        }
      }),

    /** Writes a review for a PR the user picked from a list. */
    draftReview: (userId: string, repo: string, number: number): Promise<{ problem?: string }> =>
      exclusive(userId, async () => {
        const connection = await connections.get(userId);
        return connection ? prepareReview(userId, connection.github, connection.login, repo, number) : { problem: "GitHub needs you to sign in again." };
      }),

    async describe(userId: string): Promise<string> {
      const status = await connections.status(userId);
      if (!status) return "GitHub: not connected. If the user wants something from GitHub, say in one short sentence that they need to connect it first. A Connect GitHub button is added to your reply.";
      return status.broken ? "GitHub: the user must sign in again. Use connect_github." : `GitHub: connected as ${status.login}.`;
    },
  };
}
export type GitHubTools = ReturnType<typeof createGitHubTools>;

export const toNumber = (value: unknown) => {
  const parsed = Number(String(value ?? "").replace(/^#/, ""));
  return Number.isInteger(parsed) && parsed > 0 && parsed < 2 ** 31 ? parsed : undefined;
};

function distance(a: string, b: string): number {
  if (b.includes(a) || a.includes(b)) return Math.abs(a.length - b.length) / 10;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}
