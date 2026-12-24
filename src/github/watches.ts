import type { AsUser, Query } from "../db.ts";
import type { GitHub } from "./api.ts";
import { settle, type ItemState } from "./changes.ts";
import { findLabel, listOpen, loadItems, refKey, search, type Item, type Ref } from "./items.ts";

export const MAX_WATCHES = 20;

export type WatchKind = "my_prs" | "repo" | "item" | "label";
export type WatchRequest = { kind: WatchKind; repo: string | null; number?: number; label?: string };
export type Watch = WatchRequest & { id: string; paused: boolean; createdAt: Date; checkedAt: Date };
export type Mute = { repo: string; number: number; until: Date };

export const sameRepo = (a: string | null, b: string | null) => a?.toLowerCase() === b?.toLowerCase();

export function describeWatch(watch: WatchRequest): string {
  const where = watch.repo ?? "all connected repos";
  if (watch.kind === "my_prs") return `PRs you opened or are asked to review in ${where}`;
  if (watch.kind === "repo") return `all PRs and issues in ${where}`;
  if (watch.kind === "label") return `new issues labelled "${watch.label}" in ${where}`;
  return `#${watch.number} in ${where}`;
}

export const loadWatches = async (query: Query, userId: string): Promise<Watch[]> =>
  (await query("select * from watches where user_id = $1 order by id", [userId])).map((row) => ({
    id: String(row.id), kind: row.kind, repo: row.repo, paused: row.paused, createdAt: row.created_at, checkedAt: row.checked_at,
    ...(row.number !== null && { number: row.number }),
    ...(row.label !== null && { label: row.label }),
  }));

export const loadMutes = async (query: Query, userId: string): Promise<Mute[]> =>
  query("select repo, number, until from mutes where user_id = $1", [userId]) as Promise<Mute[]>;

export const saveState = (query: Query, userId: string, ref: Ref, state: ItemState) =>
  query(
    `insert into item_states (user_id, repo, number, state) values ($1, $2, $3, $4)
     on conflict (user_id, repo, number) do update set state = excluded.state`,
    [userId, ref.repo, ref.number, JSON.stringify(state)],
  );

/** The open items a watch covers now, and which of them wait for the user's review. */
export async function findItems(github: GitHub, watch: WatchRequest, repos: ReadonlySet<string>): Promise<{ refs: Ref[]; reviews: Set<string> }> {
  if (watch.kind === "my_prs") {
    const scope = watch.repo ? ` repo:${watch.repo}` : "";
    const [mine, reviews] = await Promise.all(["author:@me", "review-requested:@me"].map((who) =>
      search(github, `is:pr is:open archived:false ${who}${scope}`, repos)));
    return { refs: [...mine!, ...reviews!], reviews: new Set(reviews!.map(refKey)) };
  }
  if (watch.kind === "item") return { refs: [{ repo: watch.repo!, number: watch.number! }], reviews: new Set() };
  const lists = await Promise.all([
    listOpen(github, watch.repo!, "issues", watch.label),
    ...(watch.kind === "repo" ? [listOpen(github, watch.repo!, "pullRequests")] : []),
  ]);
  return { refs: lists.flat(), reviews: new Set() };
}

export type StartResult = { watch: WatchRequest; open: number; item?: Item } | { problem: string };

/** Starts a watch and records the current state, so only later changes cause alerts. */
export async function startWatch(asUser: AsUser, github: GitHub, userId: string, request: WatchRequest, repos: ReadonlySet<string>): Promise<StartResult> {
  let watch = request;
  if (watch.kind === "label") {
    const label = await findLabel(github, watch.repo!, watch.label!);
    if (!label) return { problem: `There is no label "${watch.label}" in ${watch.repo}.` };
    watch = { ...watch, label };
  }
  const { refs } = await findItems(github, watch, repos);
  const items = await loadItems(github, refs);
  const only = watch.kind === "item" ? items.get(refKey(refs[0]!)) : undefined;
  if (watch.kind === "item" && !only) return { problem: `There is no PR or issue #${watch.number} in ${watch.repo}.` };
  if (only && !only.open) return { problem: `#${watch.number} is already closed.` };

  return asUser(userId, async (query): Promise<StartResult> => {
    const existing = await loadWatches(query, userId);
    const same = existing.some((old) =>
      old.kind === watch.kind && sameRepo(old.repo, watch.repo) && old.number === watch.number && old.label === watch.label);
    if (same) return { problem: `Already watching ${describeWatch(watch)}.` };
    if (existing.length >= MAX_WATCHES) return { problem: `The limit is ${MAX_WATCHES} watches. Stop one first.` };
    await query("insert into watches (user_id, kind, repo, number, label) values ($1, $2, $3, $4, $5)",
      [userId, watch.kind, watch.repo, watch.number ?? null, watch.label ?? null]);
    for (const item of items.values()) {
      const state = JSON.stringify({ ...settle(item), newOnly: watch.kind === "label" });
      // Keep what another watch already recorded, but let a full watch replace a label-only one.
      await query(
        `insert into item_states (user_id, repo, number, state) values ($1, $2, $3, $4)
         on conflict (user_id, repo, number) do update set state = excluded.state
         where (item_states.state->>'newOnly')::boolean and not (excluded.state->>'newOnly')::boolean`,
        [userId, item.repo, item.number, state],
      );
    }
    return { watch, open: items.size, ...(only && { item: only }) };
  });
}

export const stopWatches = (asUser: AsUser, userId: string, ids: string[]) =>
  asUser(userId, (query) => query("delete from watches where user_id = $1 and id = any($2::bigint[])", [userId, ids]));

/** Holds alerts back. An empty repo means everything, and number 0 means the whole repo. */
export const mute = (asUser: AsUser, userId: string, repo: string, number: number, until: Date) =>
  asUser(userId, (query) =>
    query(
      `insert into mutes (user_id, repo, number, until) values ($1, $2, $3, $4)
       on conflict (user_id, repo, number) do update set until = excluded.until`,
      [userId, repo, number, until],
    ));

/** Ends mutes now. The next check sends the summary of what was held back. */
export const unmute = (asUser: AsUser, userId: string, repo: string | null, number?: number) =>
  asUser(userId, (query) =>
    query(
      `update mutes set until = now() where user_id = $1 and until > now()
       and ($2::text is null or lower(repo) = lower($2)) and ($3::integer is null or number = $3) returning repo, number`,
      [userId, repo, number ?? null],
    ));
