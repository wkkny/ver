import { randomBytes } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { createOutbox, type Card } from "../src/cards.ts";
import { createVault } from "../src/crypto.ts";
import { createAsUser, migrate, type Transaction } from "../src/db.ts";
import { GitHubError, type GitHub, type SignIn } from "../src/github/api.ts";
import { createConnections } from "../src/github/connection.ts";
import { createPoller } from "../src/github/poller.ts";
import type { Triage } from "../src/github/triage.ts";
import { createGitHubTools } from "../src/github/tools.ts";
import { createKeyedQueue } from "../src/queue.ts";
import type { Chat } from "../src/sarvam.ts";
import { createSettings } from "../src/settings.ts";
import { createReminders } from "../src/reminders/reminders.ts";

export const ALICE = "111111111111111111";
export const BOB = "222222222222222222";

/** A real Postgres running inside the test. */
export async function openTestDatabase() {
  const lite = new PGlite();
  const transaction: Transaction = (run) =>
    lite.transaction((tx) =>
      run(async (sql, params) => (params ? (await tx.query(sql, params)).rows : ((await tx.exec(sql)).at(-1)?.rows ?? []))),
    ) as Promise<any>;
  await migrate(transaction);
  return { transaction, asUser: createAsUser(transaction) };
}

type Node = Record<string, any>;
let nextId = 1;

/** A small stand-in for GitHub. Every token is the user's login. */
export class FakeGitHub {
  items = new Map<string, Node>();
  access = new Map<string, string[]>();
  failure: GitHubError | undefined;
  logs = new Map<string, string>();
  files: Node[] = [{ filename: "session.ts", patch: "+throw" }];
  posts: { login: string; path: string; body: any }[] = [];
  postFailure: GitHubError | undefined;
  clock = Date.now();

  /** GitHub's time moves forward with every change. */
  tick = () => new Date((this.clock += 1000)).toISOString();

  add(repo: string, number: number, type: "PullRequest" | "Issue", author: string, extra: Node = {}) {
    const at = this.tick();
    const node: Node = {
      __typename: type, id: `item-${nextId++}`, number, title: `Title ${number}`, url: `https://github.com/${repo}/issues/${number}`,
      [type === "Issue" ? "state" : "prState"]: "OPEN", createdAt: at, updatedAt: at, author: { login: author, __typename: "User" },
      timelineItems: { nodes: [] }, labels: [], reviewers: [],
      ...(type === "PullRequest" && { mergeable: "MERGEABLE", headRefOid: "sha1", commits: { nodes: [{ commit: { oid: "sha1", statusCheckRollup: null } }] } }),
      ...extra,
    };
    this.items.set(`${repo}#${number}`, node);
    return node;
  }

  event(node: Node, type: string, login: string, extra: Node = {}) {
    const at = this.tick();
    const who = { login, __typename: login.endsWith("[bot]") ? "Bot" : "User" };
    node.timelineItems.nodes.push({ __typename: type, id: `event-${nextId++}`, createdAt: at, author: who, actor: who, ...extra });
    node.updatedAt = at;
  }

  close(node: Node, login: string, type = "ClosedEvent") {
    node[node.__typename === "Issue" ? "state" : "prState"] = type === "MergedEvent" ? "MERGED" : "CLOSED";
    this.event(node, type, login);
  }

  checks(node: Node, results: Record<string, string>, sha = node.headRefOid) {
    node.headRefOid = sha;
    const nodes = Object.entries(results).map(([name, conclusion]) => ({
      __typename: "CheckRun", name, databaseId: 77, detailsUrl: "https://github.com/a/b/actions/runs/1/job/77",
      ...(conclusion === "RUNNING" ? { status: "IN_PROGRESS", conclusion: null } : { status: "COMPLETED", conclusion }),
    }));
    node.commits = { nodes: [{ commit: { oid: sha, statusCheckRollup: { contexts: { totalCount: nodes.length, nodes } } } }] };
  }

  connect = (login: string): GitHub => {
    const guard = () => {
      if (this.failure) throw this.failure;
    };
    const visible = (repo: string) => (this.access.get(login) ?? []).includes(repo);
    const isOpen = (node: Node) => (node.state ?? node.prState) === "OPEN";
    return {
      rest: async (path) => {
        guard();
        if (path === "/user") return { id: login.length, login };
        if (path.startsWith("/user/installations?")) return { installations: [{ id: 1 }] };
        if (path.startsWith("/user/installations/1/")) return { repositories: (this.access.get(login) ?? []).map((full_name) => ({ full_name })) };
        const pull = /^\/repos\/([^/]+\/[^/]+)\/pulls\/(\d+)$/.exec(path);
        const node = pull && visible(pull[1]!) && this.items.get(`${pull[1]}#${pull[2]}`);
        if (node) return { title: node.title, body: "Fixes login", user: node.author, state: isOpen(node) ? "open" : "closed", head: { sha: node.headRefOid }, changed_files: 1 };
        if (path.includes("/files")) return this.files;
        throw new GitHubError("missing", path);
      },
      post: async (path, body) => {
        guard();
        if (this.postFailure) throw this.postFailure;
        this.posts.push({ login, path, body });
        return { html_url: "https://github.com/new" };
      },
      text: async (path) => {
        guard();
        const log = this.logs.get(path);
        if (log === undefined) throw new GitHubError("missing", path);
        return log;
      },
      graphql: async (query, variables: any = {}) => {
        guard();
        if (query.includes("search(")) {
          const nodes = [...this.items].filter(([key, node]) => {
            const repo = key.split("#")[0]!;
            const scope = / repo:(\S+)/.exec(variables.text)?.[1];
            return visible(repo) && isOpen(node) && (!scope || scope === repo) &&
              (node.__typename === "Issue") === variables.text.includes("is:issue") &&
              (variables.text.includes("review-requested:@me") ? node.reviewers.includes(login) : node.author.login === login);
          });
          return { search: { nodes: nodes.map(([key, node]) => ({ number: node.number, repository: { nameWithOwner: key.split("#")[0] } })) } };
        }
        if (query.includes("label(name")) return { repository: { label: variables.label === "nope" ? null : { name: variables.label } } };
        if (query.includes("orderBy")) {
          const repo = `${variables.owner}/${variables.name}`;
          const issues = query.includes("issues(states");
          const nodes = [...this.items].filter(([key, node]) =>
            key.startsWith(`${repo}#`) && isOpen(node) && (node.__typename === "Issue") === issues &&
            (!variables.labels || node.labels.includes(variables.labels[0]))).map(([, node]) => node);
          return { repository: visible(repo) ? { [issues ? "issues" : "pullRequests"]: { nodes, pageInfo: { hasNextPage: false } } } : null };
        }
        const result: Node = {};
        for (let i = 0; variables[`n${i}`]; i++) {
          const repo = `${variables[`o${i}`]}/${variables[`r${i}`]}`;
          result[`i${i}`] = visible(repo) ? { item: this.items.get(`${repo}#${variables[`n${i}`]}`) ?? null } : null;
        }
        return structuredClone(result);
      },
    };
  };
}

export async function setupGitHub(signIn: Partial<SignIn> = {}, triage?: Triage, chat: Chat = async () => ({ text: "Looks right.\n- `throw` has no message.", toolCalls: [] })) {
  const { transaction, asUser } = await openTestDatabase();
  const github = new FakeGitHub();
  github.access.set("alice", ["alice/my-app"]).set("bob", ["alice/my-app"]);
  const sent: { userId: string; id: string; card: Card }[] = [];
  const outbox = createOutbox(asUser, async (userId, id, card) => (sent.push({ userId, id, card }), { messageId: `m${id}` }));
  const vault = createVault(randomBytes(32).toString("base64"));
  const errors: unknown[] = [];
  const logError = (_: string, error: unknown) => void errors.push(error);
  const exclusive = createKeyedQueue();
  const connections = createConnections({
    asUser, vault, outbox, logError, installUrl: "https://github.com/apps/x/installations/new",
    signIn: signIn as SignIn, connect: github.connect, wait: async () => {},
  });
  let offset = 0;
  const makePoller = () => createPoller({
    asUser, transaction, connections, outbox, exclusive, invited: new Set([ALICE, BOB]), logError, ...(triage && { triage }), now: () => Date.now() + offset,
  });
  let poller = makePoller();
  const tools = createGitHubTools({ asUser, connections, outbox, exclusive, chat });

  for (const [id, login] of [[ALICE, "alice"], [BOB, "bob"]] as const) {
    await asUser(id, async (query) => {
      await query("insert into users (id) values ($1)", [id]);
      await query("insert into connections (user_id, service, account_id, login, secret) values ($1, 'github', $2, $3, $4)",
        [id, String(login.length), login, vault.seal(id, JSON.stringify({ accessToken: login }))]);
    });
  }
  return {
    transaction, asUser, github, sent, connections, tools, vault, outbox, exclusive, errors, reminders: createReminders(asUser), settings: createSettings(asUser),
    /** Runs one check and returns the cards it sent. */
    async check() {
      sent.length = 0;
      await poller.run();
      for (const id of [ALICE, BOB]) await outbox.flush(id);
      return sent.map(({ card }) => card);
    },
    restart: () => void (poller = makePoller()),
    later: (ms: number) => void (offset += ms),
    run: (name: string, args: Record<string, unknown> = {}, userId = ALICE): Promise<any> => tools.run(userId, name, args),
  };
}
