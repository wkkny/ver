import type { Button, Card, Menu, Tone } from "../cards.ts";
import { escapeMarkdown as escape } from "../text.ts";
import type { GitHubEvent, Item } from "./items.ts";

/** What the user was last told about an item. All times come from GitHub's clock. */
export type ItemState = {
  updatedAt: string;
  seenAt: string;
  /** Events that happened at exactly seenAt and were already handled. */
  seenIds: string[];
  checks: { sha: string; ok: boolean } | null;
  conflict: boolean;
  /** The user hasn't been told about this new item yet. */
  isNew: boolean;
  /** Only report the item being new, not what happens to it later. */
  newOnly: boolean;
};

/** `short` is used when several changes share one message. `said` holds the comments, for deciding how urgent it is. */
export type Change = { key: string; title: string; short: string; detail?: string; tone?: Tone; failedChecks?: true; said?: string[] };

const TONES: Record<string, Tone> = { "❌": "bad", "⚠️": "warning", "✋": "warning", "👀": "warning", "✅": "good", "🎉": "good" };

const code = (text: string) => `\`${text.replace(/[`\s]+/g, " ").trim()}\``;
const time = (iso: string) => new Date(iso).getTime();

export const itemName = (item: Item) => `#${item.number} "${escape(item.title.length > 120 ? `${item.title.slice(0, 119)}…` : item.title)}"`;

/** The state after everything visible now has been handled. */
export function settle(item: Item, previous?: ItemState): ItemState {
  const last = item.events.reduce((latest, event) => (time(event.at) > time(latest) ? event.at : latest), previous?.seenAt ?? item.createdAt);
  return {
    updatedAt: item.updatedAt,
    seenAt: last,
    seenIds: [
      ...(previous && previous.seenAt === last ? previous.seenIds : []),
      ...item.events.filter((event) => time(event.at) === time(last)).map((event) => event.id),
    ].filter((id, i, all) => all.indexOf(id) === i),
    checks: item.checks && item.sha ? { sha: item.sha, ok: !item.checks.failed.length } : (previous?.checks ?? null),
    conflict: item.conflict ?? previous?.conflict ?? false,
    isNew: false,
    newOnly: previous?.newOnly ?? false,
  };
}

/** The starting state for an item that appeared while a watch was running. Changes before `since` are not news. New PRs are news only in a watched repo. */
export function firstSeen(item: Item, since: Date, { newOnly, wholeRepo }: { newOnly: boolean; wholeRepo: boolean }): ItemState {
  const born = time(item.createdAt) > since.getTime();
  const now = settle(item);
  return {
    updatedAt: "",
    seenAt: since.toISOString(),
    seenIds: [],
    checks: born ? null : now.checks,
    conflict: born ? false : now.conflict,
    isNew: born && (item.type === "issue" || wholeRepo),
    newOnly,
  };
}

/** Compares an item with what the user was last told. `me` is the user's GitHub login. */
export function findChanges(previous: ItemState, item: Item, me: string, teamRequest = false): Change[] {
  const isMe = (login?: string) => login?.toLowerCase() === me.toLowerCase();
  const name = itemName(item);
  const changes: Change[] = [];
  const add = (key: string, icon: string, what: string, detail?: string) =>
    changes.push({ key, title: `${icon} ${what} ${name}`, short: `${icon} ${what.replace(/ (on|for|of)$/, "")}`, ...(detail && { detail }), ...(TONES[icon] && { tone: TONES[icon] }) });

  if (previous.isNew && !isMe(item.author?.login)) add(`new:${item.id}`, "🆕", item.type === "pr" ? "New PR" : "New issue", `Opened by ${who(item.author)}`);
  if (previous.newOnly) return changes;

  const fresh = item.events.filter((event) =>
    (time(event.at) > time(previous.seenAt) || (time(event.at) === time(previous.seenAt) && !previous.seenIds.includes(event.id))) &&
    !isMe(event.actor?.login));
  const merged = fresh.some((event) => event.kind === "merged") || item.events.some((event) => event.kind === "merged");
  const people = (kind: GitHubEvent["kind"]) => fresh.filter((event) => event.kind === kind && !event.actor?.bot);

  for (const event of people("review")) {
    const [icon, what] = event.verdict === "approved" ? ["✅", "approved"]
      : event.verdict === "changes_requested" ? ["✋", "asked for changes on"] : ["💬", "reviewed"];
    add(event.id, icon, `${who(event.actor)} ${what}`);
    if (event.text) changes.at(-1)!.said = [event.text];
  }
  const comments = people("comment");
  if (comments.length) {
    const names = [...new Set(comments.map((event) => who(event.actor)))].join(", ");
    add(comments[0]!.id, "💬", comments.length === 1 ? `${names} commented on` : `${comments.length} new comments on`,
      comments.length === 1 ? undefined : `From ${names}`);
    for (const event of comments.slice(1)) changes.at(-1)!.key += ` ${event.id}`;
    changes.at(-1)!.said = comments.flatMap((event) => event.text ?? []);
  }
  for (const event of fresh) {
    if (event.kind === "review_requested" && (isMe(event.target) || (!event.target && teamRequest)) && item.open) {
      add(event.id, "👀", "Your review is needed on");
    } else if (event.kind === "assigned" && isMe(event.target)) add(event.id, "📌", `${who(event.actor)} assigned you`);
    else if (event.kind === "merged") add(event.id, "🎉", `${who(event.actor)} merged`);
    else if (event.kind === "closed" && !merged) add(event.id, "🚪", `${who(event.actor)} closed`);
    else if (event.kind === "reopened") add(event.id, "🔄", `${who(event.actor)} reopened`);
  }

  if (item.open && item.checks && item.sha) {
    const { failed, total } = item.checks;
    if (failed.length && (previous.checks?.ok !== false || previous.checks.sha !== item.sha)) {
      const names = failed.slice(0, 5).map((check) => code(check.name)).join(", ") + (failed.length > 5 ? ` and ${failed.length - 5} more` : "");
      add(`failed:${item.id}:${item.sha}`, "❌", "Checks failed on", `${failed.length} of ${total} checks failed: ${names}`);
      changes.at(-1)!.failedChecks = true;
    } else if (!failed.length && previous.checks?.ok === false) add(`passed:${item.id}:${item.sha}`, "✅", "Checks pass again on");
  }
  if (item.open && item.conflict && !previous.conflict) add(`conflict:${item.id}:${item.sha}`, "⚠️", "Merge conflict on");
  return changes;
}

const who = (actor: Item["author"]) => (actor ? escape(actor.login) : "Someone");

/** One message for everything that changed on an item. */
export function changeCard(item: Item, changes: Change[]): Card {
  const [only] = changes;
  const tone = (["bad", "warning", "good"] as const).find((wanted) => changes.some((change) => change.tone === wanted));
  const buttons: Button[] = [{ label: "Open", url: item.url }];
  if (changes.some((change) => change.failedChecks) && item.sha) {
    buttons.push({ label: "Explain", action: { type: "explain", repo: item.repo, number: item.number, sha: item.sha, checks: item.checks!.failed.slice(0, 5) } });
  }
  return {
    ...(changes.length === 1
      ? { title: only!.title, lines: only!.detail ? [only!.detail] : [] }
      : { title: itemName(item), lines: changes.map(changeLine) }),
    url: item.url,
    footer: item.repo,
    ...(item.open && { menus: [muteMenu(item.repo, item.number)] }),
    ...(tone && { tone }),
    buttons,
  };
}

const muteMenu = (repo: string, number: number): Menu => ({
  placeholder: "Mute",
  once: true,
  options: [
    { label: "This, for 1 hour", action: { type: "mute", repo, number, minutes: 60 } },
    { label: "This, for 1 day", action: { type: "mute", repo, number, minutes: 1440 } },
    { label: "This, for 1 week", action: { type: "mute", repo, number, minutes: 7 * 1440 } },
    { label: "The whole repo, for 1 day", description: repo, action: { type: "mute", repo, number: 0, minutes: 1440 } },
  ],
});

const changeLine = (change: Change) => (change.detail ? `${change.short}. ${change.detail}` : change.short);

/** One message for everything that changed while alerts were muted. */
export function mutedSummaryCard(groups: { item: Item; changes: Change[] }[]): Card {
  const shown = groups.slice(0, 12).map(({ item, changes }) =>
    `[${itemName(item)}](${item.url}) in ${escape(item.repo)}\n${changes.slice(0, 5).map((change) => `- ${changeLine(change)}`).join("\n")}`);
  if (groups.length > 12) shown.push(`And ${groups.length - 12} more.`);
  return { title: "What changed while you had alerts muted", lines: shown };
}

export const changeKeys = (changes: Change[]) => changes.flatMap((change) => change.key.split(" "));
