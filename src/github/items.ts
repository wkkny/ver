import type { GitHub } from "./api.ts";

export type FailedCheck = { name: string; job: number | null };
export type Actor = { login: string; bot: boolean } | null;

export type GitHubEvent = {
  id: string;
  kind: "review" | "comment" | "review_requested" | "assigned" | "merged" | "closed" | "reopened";
  at: string;
  actor: Actor;
  /** For a review: approved, changes_requested or commented. */
  verdict?: string;
  /** For a request or assignment: the user's login, or undefined for a team. */
  target?: string;
  /** What a comment or review says. */
  text?: string;
};

export type Item = {
  type: "pr" | "issue";
  id: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  open: boolean;
  createdAt: string;
  updatedAt: string;
  author: Actor;
  events: GitHubEvent[];
  sha?: string;
  /** undefined until GitHub has worked it out. */
  conflict?: boolean;
  /** undefined while checks are running, or if there are none. */
  checks?: { total: number; failed: FailedCheck[] };
  changesRequested?: boolean;
};

export type Ref = { repo: string; number: number };
export const refKey = ({ repo, number }: Ref) => `${repo.toLowerCase()}#${number}`;

/** Repos where the user installed the GitHub App and that they can still open. */
export async function listRepos(github: GitHub): Promise<string[]> {
  const repos: string[] = [];
  const pages = async (path: string, field: string, each: (entry: any) => unknown) => {
    for (let page = 1; page <= 10; page++) {
      const entries: any[] = (await github.rest(`${path}?per_page=100&page=${page}`))[field];
      for (const entry of entries) await each(entry);
      if (entries.length < 100) return;
    }
  };
  await pages("/user/installations", "installations", async (installation) => {
    if (installation.suspended_at) return;
    await pages(`/user/installations/${installation.id}/repositories`, "repositories", (repo) => repos.push(repo.full_name));
  });
  return repos;
}

/** Finds open or closed items with GitHub's search, limited to repos in `repos`. */
export async function search(github: GitHub, text: string, repos: ReadonlySet<string>): Promise<Ref[]> {
  const data = await github.graphql(
    `query($text: String!) { search(type: ISSUE, first: 100, query: $text) { nodes {
      ... on PullRequest { number repository { nameWithOwner } }
      ... on Issue { number repository { nameWithOwner } }
    } } }`,
    { text },
  );
  return data.search.nodes
    .map((node: any) => ({ repo: node.repository.nameWithOwner, number: node.number }))
    .filter((ref: Ref) => repos.has(ref.repo));
}

/** Open items in a repo, newest first, up to 300 of each type. */
export async function listOpen(github: GitHub, repo: string, field: "pullRequests" | "issues", label?: string): Promise<Ref[]> {
  const [owner, name] = repo.split("/");
  const refs: Ref[] = [];
  let after: string | null = null;
  for (let page = 0; page < 3; page++) {
    const data: any = await github.graphql(
      `query($owner: String!, $name: String!, $after: String, $labels: [String!]) { repository(owner: $owner, name: $name) {
        ${field}(states: OPEN, first: 100, after: $after, labels: $labels, orderBy: { field: CREATED_AT, direction: DESC }) {
          nodes { number } pageInfo { hasNextPage endCursor }
        } } }`,
      { owner, name, after, labels: label ? [label] : null },
    );
    const list = data.repository?.[field];
    if (!list) break;
    refs.push(...list.nodes.map((node: any) => ({ repo, number: node.number })));
    if (!list.pageInfo.hasNextPage) break;
    after = list.pageInfo.endCursor;
  }
  return refs;
}

export async function findLabel(github: GitHub, repo: string, label: string): Promise<string | undefined> {
  const [owner, name] = repo.split("/");
  const data = await github.graphql(
    "query($owner: String!, $name: String!, $label: String!) { repository(owner: $owner, name: $name) { label(name: $label) { name } } }",
    { owner, name, label },
  );
  return data.repository?.label?.name;
}

const WHO = "{ login __typename }";
const DETAILS = `
fragment Details on IssueOrPullRequest {
  __typename
  ... on Issue {
    id number title url state createdAt updatedAt author ${WHO}
    timelineItems(last: 50, itemTypes: [ISSUE_COMMENT, ASSIGNED_EVENT, CLOSED_EVENT, REOPENED_EVENT]) { nodes { ...Event } }
  }
  ... on PullRequest {
    id number title url prState: state createdAt updatedAt author ${WHO}
    mergeable headRefOid reviewDecision
    timelineItems(last: 50, itemTypes: [PULL_REQUEST_REVIEW, ISSUE_COMMENT, REVIEW_REQUESTED_EVENT, MERGED_EVENT, CLOSED_EVENT, REOPENED_EVENT]) { nodes { ...Event } }
    commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100) { totalCount nodes {
      __typename
      ... on CheckRun { name status conclusion databaseId detailsUrl }
      ... on StatusContext { context statusState: state }
    } } } } } }
  }
}
fragment Event on Node {
  __typename id
  ... on IssueComment { createdAt bodyText author ${WHO} }
  ... on PullRequestReview { createdAt bodyText submittedAt verdict: state author ${WHO} }
  ... on ReviewRequestedEvent { createdAt actor ${WHO} requestedReviewer { __typename ... on User { login } } }
  ... on AssignedEvent { createdAt actor ${WHO} assignee { __typename ... on User { login } } }
  ... on MergedEvent { createdAt actor ${WHO} }
  ... on ClosedEvent { createdAt actor ${WHO} }
  ... on ReopenedEvent { createdAt actor ${WHO} }
}`;

/** Loads the current state of each item. Items that are gone, or that the user can't see, are left out. */
export async function loadItems(github: GitHub, refs: Ref[]): Promise<Map<string, Item>> {
  const items = new Map<string, Item>();
  for (let start = 0; start < refs.length; start += 20) {
    const batch = refs.slice(start, start + 20);
    const params = batch.map((_, i) => `$o${i}: String!, $r${i}: String!, $n${i}: Int!`).join(", ");
    const fields = batch.map((_, i) => `i${i}: repository(owner: $o${i}, name: $r${i}) { nameWithOwner item: issueOrPullRequest(number: $n${i}) { ...Details } }`);
    const variables = Object.fromEntries(batch.flatMap(({ repo, number }, i) => {
      const [owner, name] = repo.split("/");
      return [[`o${i}`, owner], [`r${i}`, name], [`n${i}`, number]];
    }));
    const data = await github.graphql(`query(${params}) { ${fields.join("\n")} } ${DETAILS}`, variables);
    batch.forEach((ref, i) => {
      const found = data[`i${i}`];
      if (found?.item) items.set(refKey(ref), toItem(ref.repo, found.item));
    });
  }
  return items;
}

const toActor = (node: any): Actor => node && { login: node.login, bot: node.__typename === "Bot" };

const EVENT_KINDS: Record<string, GitHubEvent["kind"]> = {
  IssueComment: "comment",
  PullRequestReview: "review",
  ReviewRequestedEvent: "review_requested",
  AssignedEvent: "assigned",
  MergedEvent: "merged",
  ClosedEvent: "closed",
  ReopenedEvent: "reopened",
};

function toItem(repo: string, node: any): Item {
  const events: GitHubEvent[] = node.timelineItems.nodes
    .filter((event: any) => event && EVENT_KINDS[event.__typename] && event.verdict !== "PENDING")
    .map((event: any) => ({
      id: event.id,
      kind: EVENT_KINDS[event.__typename],
      at: event.submittedAt ?? event.createdAt,
      actor: toActor(event.author ?? event.actor),
      verdict: event.verdict?.toLowerCase(),
      target: (event.requestedReviewer ?? event.assignee)?.login,
      ...(event.bodyText && { text: event.bodyText.slice(0, 1_000) }),
    }));
  const item: Item = {
    type: node.__typename === "PullRequest" ? "pr" : "issue",
    id: node.id, repo, number: node.number, title: node.title, url: node.url,
    open: (node.state ?? node.prState) === "OPEN",
    createdAt: node.createdAt, updatedAt: node.updatedAt, author: toActor(node.author),
    events,
  };
  if (item.type === "pr") {
    item.sha = node.headRefOid;
    item.conflict = node.mergeable === "UNKNOWN" ? undefined : node.mergeable === "CONFLICTING";
    item.checks = toChecks(node.commits.nodes[0]?.commit, node.headRefOid);
    item.changesRequested = node.reviewDecision === "CHANGES_REQUESTED";
  }
  return item;
}

function toChecks(commit: any, head: string): Item["checks"] {
  const contexts = commit?.statusCheckRollup?.contexts;
  if (!contexts?.nodes.length || commit.oid !== head) return undefined;
  const failed: FailedCheck[] = [];
  for (const node of contexts.nodes) {
    if (node.__typename === "CheckRun") {
      if (node.status !== "COMPLETED") return undefined;
      if (["FAILURE", "TIMED_OUT", "STARTUP_FAILURE"].includes(node.conclusion)) {
        // For GitHub Actions, the check's ID is also its job ID.
        failed.push({ name: node.name, job: /\/actions\/runs\//.test(node.detailsUrl ?? "") ? node.databaseId : null });
      }
    } else {
      if (["PENDING", "EXPECTED"].includes(node.statusState)) return undefined;
      if (["FAILURE", "ERROR"].includes(node.statusState)) failed.push({ name: node.context, job: null });
    }
  }
  return { total: contexts.totalCount, failed };
}
