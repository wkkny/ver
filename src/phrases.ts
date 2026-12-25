import { readFileSync } from "node:fs";
import type { Card } from "./cards.ts";
import { ENGLISH, HINGLISH, isLatin } from "./languages.ts";

/**
 * Everything Ver's code writes itself, such as cards and buttons. The translations in locales/ were made with Sarvam 105B by
 * scripts/translate-phrases.ts and are stored, so reminders and alerts arrive in the user's language even when Sarvam is down.
 *
 * {when}, {often} and {what} are phrases too, so they are translated. Everything else in braces is a name, number or text
 * from the user or GitHub, and is never changed.
 */
export const PHRASES = [
  // Reminders
  "Reminder set", "{when}, then {often}", "{often}, up to {n} more times", "{often}, up to 1 more time", "just once",
  "every day", "every weekday", "every week", "every month", "every hour", "every {n} minutes", "every {n} hours", "every {n} days",
  "If you don't tap Done, I'll remind you {often}.", "I'll remind you {when}.", "That's my suggestion.",
  "Change how often I follow up", "Every 10 minutes", "Every 30 minutes", "Every hour", "Every day", "Just once", "Up to {n} more times",
  "I was offline.", "This was due {when}.", "Reminder {n} of {m}", "Still waiting: {text}",
  "I won't remind you again about this one, but it stays on your list.", "That's the last one until {when}.",
  "Done", "Delete", "In 1 hour", "Another time", "In 10 minutes", "In 3 hours", "Tomorrow", "In a week", "Mark one as done", "Delete one",
  "Done!", "Next: {when}.", "Not done yet", "Reminder deleted.", "This one is already finished, deleted or replaced by a newer reminder.",
  "What should I remind you about, and when?", "For example: {text}.",
  // GitHub changes
  "New PR {item}", "New issue {item}", "{who} approved {item}", "{who} asked for changes on {item}", "{who} reviewed {item}",
  "{who} commented on {item}", "{n} new comments on {item}", "Your review is needed on {item}", "{who} assigned you {item}",
  "{who} merged {item}", "{who} closed {item}", "{who} reopened {item}", "Checks failed on {item}", "Checks pass again on {item}",
  "Merge conflict on {item}", "{item} is closed",
  "New PR", "New issue", "{who} approved", "{who} asked for changes", "{who} reviewed", "{who} commented", "{n} new comments",
  "Your review is needed", "{who} assigned you", "{who} merged", "{who} closed", "{who} reopened", "Checks failed", "Checks pass again", "Merge conflict",
  "Opened by {who}", "From {names}", "{n} of {m} checks failed: {names}", "What changed while you had alerts muted", "And {n} more.", "{n} GitHub updates that could wait",
  "Open", "Explain", "Mute", "This, for 1 hour", "This, for 1 day", "This, for 1 week", "The whole repo, for 1 day",
  "Muted until {when}.", "{repo} muted until {when}.", "Unmuted.", "Anything held back arrives in a minute.", "Unmute", "Unmute all",
  // Watches
  "PRs you opened or are asked to review in {what}", "all PRs and issues in {what}", "new issues labelled {label} in {what}", "#{n} in {what}", "all connected repos",
  "Watching {what}.", "{n} open now.", "Stop watching", "Stopped watching.", "I've stopped watching it.", "I can't find #{n} any more",
  "Which repo did you mean?", "If it isn't here, give me access to it on GitHub first.", "Explain failed checks", "Review #{n}", "Why checks failed on #{n}",
  "I can't get the log for this check, so I won't guess at the cause.", "Open it on GitHub to see what happened.",
  // Drafts
  "Post this review on #{n}?", "Approve #{n}?", "Ask for changes on #{n}?", "Post this comment on #{n}?", "Create this issue?",
  "Post review", "Approve PR", "Ask for changes", "Post comment", "Create issue", "Discard", "Draft a review",
  "Nothing is posted until you tap.", "This draft expires in 24 hours.", "This PR is long, so I only read part of the changes.",
  "Posted on GitHub.", "Discarded.", "Nothing was posted.", "This draft expired, so nothing was posted.", "Ask me to prepare it again.",
  "There's a newer draft, so nothing was posted.", "This PR has new commits, so nothing was posted.", "Ask me for a new review.",
  "GitHub didn't allow this, so nothing was posted.", "Give Ver write access to issues and PRs, then try again.", "GitHub refused this, so nothing was posted.",
  "GitHub didn't answer, so I can't tell if this was posted.", "Check there first.", "#{n} is closed.",
  // Connecting GitHub
  "Connect GitHub", "Reconnect", "Choose repos", "Open GitHub", "Try again", "Disconnect", "Disconnect GitHub?", "Connected to GitHub as {who}",
  "This deletes your GitHub sign-in, watches and alerts from Ver.", "Disconnected.", "Your GitHub data is deleted from Ver.",
  "One more step: choose which repos I can see.", "Choose which repos I can see.", "I can see {n} repos.", "I can see 1 repo.", "You can change that on GitHub.",
  "Open GitHub and enter this code: {code}", "It works once, for 10 minutes.", "Don't share it.", "That GitHub code expired", "Want a new one?",
  "I couldn't connect to GitHub", "Something went wrong while signing in.", "GitHub needs you to sign in again", "I've paused your watches.",
  "They'll continue from where they stopped.", "I lost access to something you're watching", "I've paused this.", "It continues if you give me access again.",
  "GitHub alerts will be late", "GitHub is limiting how often I can check.", "I'll catch up when it lets me.",
  "I can't reach GitHub", "It has been failing for 30 minutes.", "I'll keep trying and catch up when it's back.",
  // Problems
  "That didn't work.", "Try again in a minute.", "I can't think right now.", "Try again in a minute?", "You've used all {n} of today's messages.",
  "The count resets at midnight, India time.", "I couldn't listen to that.", "Try again in a minute, or type it out?",
  "I couldn't turn that into audio this time, so here it is only as text.", "I couldn't open that.",
  "I can only read text, audio, PDFs, and JPG or PNG photos.", "That's too much for me to read.", "Could you send up to {n} files, with {m} pages in all?",
  "I couldn't read that.", "Could you try a sharper, brighter photo?", "That's too long for me.", "Could you keep it under {n} minutes?",
  "I couldn't hear any words in that.", "Could you try again?",
];

const PLACEHOLDER = /\{(\w+)\}/g;
const SHAPES: Record<string, string> = {
  n: "\\d+", m: "\\d+", who: "\\S+", repo: "[\\w.-]+/[\\w.-]+", item: "#\\d+ \".*\"", code: "\\S+", label: "\".*\"",
};
const NESTED = new Set(["when", "often", "what"]);

export const placeholders = (phrase: string) => [...phrase.matchAll(PLACEHOLDER)].map((match) => match[1]!).sort();

const patterns = PHRASES.map((phrase) => ({
  phrase,
  names: [...phrase.matchAll(PLACEHOLDER)].map((match) => match[1]!),
  regex: new RegExp(`^${phrase.split(PLACEHOLDER).map((part, i) => (i % 2 ? `(${SHAPES[part] ?? ".+"})` : part.replace(/[.*+?^$()[\]\\|]/g, "\\$&"))).join("")}$`),
})).sort((a, b) => b.phrase.replace(PLACEHOLDER, "").length - a.phrase.replace(PLACEHOLDER, "").length); // The most exact one wins.

type Locale = Record<string, string>;
const loaded = new Map<string, Locale | undefined>();

/** People who write another language in Latin letters get English cards, because they can surely read those. */
export function loadLocale(tag: string): Locale | undefined {
  if (tag === ENGLISH || (isLatin(tag) && tag !== HINGLISH)) return undefined;
  if (!loaded.has(tag)) loaded.set(tag, JSON.parse(readFileSync(new URL(`../locales/${tag}.json`, import.meta.url), "utf8")));
  return loaded.get(tag);
}

const DATE = /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), (\d{1,2}) (Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec), (\d{1,2}:\d\d [ap]m)$/;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function localizeDate(text: string, tag: string): string | undefined {
  const match = DATE.exec(text);
  if (!match || tag === HINGLISH) return match ? text : undefined;
  const [, day, date, month, time] = match;
  const name = (options: Intl.DateTimeFormatOptions, when: Date) => when.toLocaleDateString(tag.replace("od-", "or-"), { ...options, timeZone: "UTC" });
  // 4 January 1970 was a Sunday.
  return `${name({ weekday: "short" }, new Date(Date.UTC(1970, 0, 4 + DAYS.indexOf(day!))))}, ${date} ` +
    `${name({ month: "short" }, new Date(Date.UTC(1970, MONTHS.indexOf(month!.slice(0, 3)), 1)))}, ${time}`;
}

function find(text: string, tag: string, locale: Locale): { text: string; phrase: string } | undefined {
  const date = localizeDate(text, tag);
  if (date) return { text: date, phrase: "" };
  for (const { phrase, names, regex } of patterns) {
    const match = regex.exec(text);
    if (!match) continue;
    const values = names.map((name, i) => (NESTED.has(name) ? find(match[i + 1]!, tag, locale)?.text : undefined) ?? match[i + 1]!);
    // A time that can't be translated means the pattern swallowed more than the time. A {what} can be just a repo.
    if (names.some((name, i) => NESTED.has(name) && values[i] === match[i + 1] && (name !== "what" || /[.!?] /.test(values[i]!)) && tag !== HINGLISH)) continue;
    return { text: locale[phrase]!.replace(PLACEHOLDER, (_, name: string) => values[names.indexOf(name)]!), phrase };
  }
  return undefined;
}

/** Translates text that Ver's own code wrote. Anything else, such as a reminder's text or a model's reply, is returned unchanged. */
export function localize(text: string, tag: string | null | undefined): string {
  const locale = tag ? loadLocale(tag) : undefined;
  if (!locale) return text;
  return text.split("\n").map((line) => {
    const link = /^\[(.*)\]\((\S+)\)$/.exec(line);
    if (link) return `[${localize(link[1]!, tag)}](${link[2]})`;
    const [, before, words, after] = /^((?:[\p{Extended_Pictographic}\uFE0F\u200D]+ |- )*)(.*?)((?: ?\p{Extended_Pictographic})*)$/u.exec(line)!;
    if (!words) return line;
    const whole = find(words, tag!, locale);
    // The user's own text can look like several of Ver's sentences, so a phrase that ends in it is taken whole.
    if (whole?.phrase.includes("{text}")) return before + whole.text + after;
    const sentences = words.split(/(?<=[.!?]) (?=[A-Z\d])/);
    const parts = sentences.map((sentence) => (find(sentence, tag!, locale) ?? find(sentence.replace(/\.$/, ""), tag!, locale))?.text);
    if (whole && !parts.every((part) => part !== undefined)) return before + whole.text + after;
    return before + parts.map((part, i) => part ?? sentences[i]).join(" ") + after;
  }).join("\n");
}

/** Translates a card just before it is shown. Its saved copy stays in English. */
export function localizeCard(card: Card, tag: string | null | undefined): Card {
  if (!tag || !loadLocale(tag)) return card;
  const say = (text: string) => localize(text, tag);
  return {
    ...card,
    title: say(card.title),
    lines: card.lines.map(say),
    ...(card.buttons && { buttons: card.buttons.map((button) => ({ ...button, label: say(button.label) })) }),
    ...(card.menus && {
      menus: card.menus.map((menu) => ({
        ...menu, placeholder: say(menu.placeholder),
        options: menu.options.map((option) => ({ ...option, label: say(option.label), ...(option.description && { description: say(option.description) }) })),
      })),
    }),
  };
}
