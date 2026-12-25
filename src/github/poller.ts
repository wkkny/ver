import { isDeepStrictEqual } from "node:util";
import { addCard, MAX_DM_FAILURES, type Card, type Outbox } from "../cards.ts";
import type { AsUser, Transaction } from "../db.ts";
import type { KeyedQueue } from "../queue.ts";
import { GitHubError } from "./api.ts";
import { changeCard, changeKeys, findChanges, firstSeen, itemName, mutedSummaryCard, settle, type Change, type ItemState } from "./changes.ts";
import type { Connections } from "./connection.ts";
import { listRepos, loadItems, refKey, type Item, type Ref } from "./items.ts";
import type { Triage } from "./triage.ts";
import { describeWatch, findItems, loadMutes, loadWatches, sameRepo, saveState, type Watch } from "./watches.ts";

const MINUTE = 60_000;
const SEARCH_DELAY = 10 * MINUTE; // GitHub's search can list a PR a little late.

type Options = {
  asUser: AsUser;
  transaction: Transaction;
  connections: Connections;
  outbox: Outbox;
  /** Shared with everything else that uses a user's GitHub access. */
  exclusive: KeyedQueue;
  invited: ReadonlySet<string>;
  /** Without it, every alert is sent at once. */
  triage?: Triage;
  logError: (what: string, error: unknown) => void;
  now?: () => number;
};

export function createPoller({ asUser, transaction, connections, outbox, exclusive, invited, triage, logError, now = Date.now }: Options) {
  const trouble = new Map<string, { failures: number; since: number; retryAt: number; told: boolean }>();

  async function check(userId: string) {
    const connection = await connections.get(userId);
    if (!connection) return;
    const { github, login } = connection;
    const repos = new Set(await listRepos(github));
    const canSee = (repo: string | null) => (repo === null ? repos.size > 0 : [...repos].some((name) => sameRepo(name, repo)));

    const { all, mutes, states } = await asUser(userId, async (query) => ({
      all: await loadWatches(query, userId),
      mutes: await loadMutes(query, userId),
      states: (await query("select repo, number, state from item_states where user_id = $1", [userId])) as (Ref & { state: ItemState })[],
    }));
    const watches = all.filter((watch) => canSee(watch.repo));
    const lost = all.filter((watch) => !watch.paused && !canSee(watch.repo));

    // Every item covered by a watch, and the watches that cover it.
    const covered = new Map<string, { ref: Ref; by: Watch[]; review: boolean }>();
    const cover = (ref: Ref, watch: Watch, review = false) => {
      const entry = covered.get(refKey(ref)) ?? { ref, by: [], review: false };
      entry.by.push(watch);
      entry.review ||= review;
      covered.set(refKey(ref), entry);
    };
    for (const watch of watches) {
      const { refs, reviews } = await findItems(github, watch, repos);
      for (const ref of new Map(refs.map((ref) => [refKey(ref), ref])).values()) cover(ref, watch, reviews.has(refKey(ref)));
    }
    const known = new Map(states.filter(({ repo }) => canSee(repo)).map((row) => [refKey(row), row]));
    for (const row of known.values()) {
      const whole = watches.find((watch) => watch.kind === "repo" && sameRepo(watch.repo, row.repo));
      if (whole && !covered.has(refKey(row))) cover(row, whole);
    }
    // Known items that are no longer listed were closed, or no longer match.
    const leaving = [...known.values()].filter((row) => !covered.has(refKey(row)));
    const items = await loadItems(github, [...[...covered.values()].map((entry) => entry.ref), ...leaving]);

    const time = now();
    const covers = (mute: (typeof mutes)[number], ref: Ref) =>
      (!mute.repo || sameRepo(mute.repo, ref.repo)) && (!mute.number || mute.number === ref.number);
    const muted = (ref: Ref) => mutes.some((mute) => mute.until.getTime() > time && covers(mute, ref));
    const justUnmuted = (ref: Ref) => mutes.some((mute) => mute.until.getTime() <= time && covers(mute, ref));

    const save: { ref: Ref; state: ItemState }[] = [];
    const forget: Ref[] = [];
    const ended: { watch: Watch; item: Item | undefined }[] = [];
    const found: { item: Item; changes: Change[]; urgent: boolean }[] = [];

    for (const { ref, by, review } of [...covered.values(), ...leaving.map((ref) => ({ ref, by: [] as Watch[], review: false }))]) {
      const item = items.get(refKey(ref));
      const itemWatch = by.find((watch) => watch.kind === "item");
      const previous = known.get(refKey(ref))?.state;
      if (!item) {
        forget.push(ref);
        if (itemWatch) ended.push({ watch: itemWatch, item });
        continue;
      }
      if (!by.length && (item.open || previous?.newOnly)) {
        forget.push(ref);
        continue;
      }
      const newOnly = by.length ? by.every((watch) => watch.kind === "label") : (previous?.newOnly ?? false);
      let state = previous && { ...previous, newOnly };
      if (previous?.newOnly && !newOnly && !previous.isNew) state = settle(item);
      state ??= firstSeen(item, new Date(Math.min(...by.map((watch) =>
        watch.kind === "label" ? watch.createdAt.getTime() : Math.max(watch.createdAt.getTime(), watch.checkedAt.getTime() - SEARCH_DELAY)))), { newOnly, wholeRepo: by.some((watch) => watch.kind === "repo") });

      if (muted(ref)) {
        if (!previous) save.push({ ref, state });
        continue;
      }
      if (item.type === "pr" || state.updatedAt !== item.updatedAt) {
        const changes = findChanges(state, item, login, review);
        if (changes.length) found.push({ item, changes, urgent: true });
      }
      if (item.open) save.push({ ref, state: settle(item, state) });
      else {
        forget.push(ref);
        if (itemWatch) ended.push({ watch: itemWatch, item });
      }
    }

    // Decided before the transaction, because it needs a request.
    if (triage) await Promise.all(found.map(async (entry) => { entry.urgent = await triage(userId, entry.item, entry.changes, login); }));

    await asUser(userId, async (query) => {
      const reported = new Set((await query(
        "select distinct unnest(keys) as key from cards where user_id = $1 and keys && $2",
        [userId, found.flatMap(({ changes }) => changeKeys(changes))],
      )).map((row) => row.key));
      const news = found
        .map(({ item, changes, urgent }) => ({ item, urgent, changes: changes.filter((change) => !changeKeys([change]).every((key) => reported.has(key))) }))
        .filter(({ changes }) => changes.length);
      const held = news.filter(({ item }) => justUnmuted(item));
      if (held.length) await addCard(query, userId, mutedSummaryCard(held), held.flatMap(({ changes }) => changeKeys(changes)));
      for (const { item, changes, urgent } of news.filter((entry) => !held.includes(entry))) {
        await addCard(query, userId, changeCard(item, changes), changeKeys(changes), !urgent);
      }
      for (const { watch, item } of ended) {
        await query("delete from watches where user_id = $1 and id = $2", [userId, watch.id]);
        await addCard(query, userId, {
          title: item ? `${itemName(item)} is closed` : `I can't find #${watch.number} any more`,
          lines: ["I've stopped watching it."],
          footer: watch.repo!,
          ...(item && { url: item.url }),
        });
      }
      if (lost.length) await addCard(query, userId, lostAccessCard(lost));

      for (const { ref, state } of save) {
        if (!isDeepStrictEqual(known.get(refKey(ref))?.state, state)) await saveState(query, userId, ref, state);
      }
      for (const { repo, number } of forget) {
        await query("delete from item_states where user_id = $1 and repo = $2 and number = $3", [userId, repo, number]);
      }
      await query("delete from mutes where user_id = $1 and until <= $2", [userId, new Date(time)]);
      await query("update watches set paused = not (id = any($2::bigint[])) where user_id = $1", [userId, watches.map((watch) => watch.id)]);
      await query("update watches set checked_at = $3 where user_id = $1 and id = any($2::bigint[])", [userId, watches.map((watch) => watch.id), new Date(time)]);
    });
  }

  const lostAccessCard = (lost: Watch[]): Card => ({
    title: "I lost access to something you're watching",
    lines: [...lost.map((watch) => `- ${describeWatch(watch)}`), "I've paused this. It continues if you give me access again."],
    buttons: [{ label: "Reconnect", action: { type: "connect" } }],
  });

  async function handleFailure(userId: string, error: unknown) {
    logError("watch", error);
    if (error instanceof GitHubError && error.kind === "auth") {
      trouble.delete(userId);
      return connections.markBroken(userId);
    }
    const state = trouble.get(userId) ?? { failures: 0, since: now(), retryAt: 0, told: false };
    trouble.set(userId, state);
    state.failures++;
    const limited = error instanceof GitHubError && error.kind === "rate";
    state.retryAt = limited ? (error.retryAt ?? now() + MINUTE) : now() + Math.min(MINUTE * 2 ** (state.failures - 1), 15 * MINUTE);
    const late = limited && state.retryAt - now() > 10 * MINUTE;
    const down = error instanceof GitHubError && error.kind === "down" && now() - state.since >= 30 * MINUTE;
    if (!state.told && (late || down)) {
      state.told = true;
      await outbox.post(userId, late
        ? { title: "GitHub alerts will be late", lines: ["GitHub is limiting how often I can check. I'll catch up when it lets me."] }
        : { title: "I can't reach GitHub", lines: ["It has been failing for 30 minutes. I'll keep trying and catch up when it's back."] });
    }
  }

  /** Checks GitHub once for every user with watches. One user's problem never affects another. */
  async function run() {
    const users = await transaction((query) => query(
      `select distinct user_id from watches join users on users.id = user_id
       join connections using (user_id) where service = 'github' and not broken and dm_failures < $1`, [MAX_DM_FAILURES]));
    await Promise.all(users.map(async ({ user_id: userId }) => {
      if (!invited.has(userId) || (trouble.get(userId)?.retryAt ?? 0) > now()) return;
      try {
        await exclusive(userId, () => check(userId));
        trouble.delete(userId);
      } catch (error) {
        await handleFailure(userId, error).catch((failure) => logError("watch", failure));
      }
    }));
  }

  return { run };
}
