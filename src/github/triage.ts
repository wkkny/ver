import { addCard, type Card } from "../cards.ts";
import type { AsUser, Transaction } from "../db.ts";
import type { Decide } from "../decisions.ts";
import { ALERT_STYLES, type SettingsStore } from "../settings.ts";
import { defineTool, type Toolset } from "../tools.ts";
import type { Change } from "./changes.ts";
import type { Item } from "./items.ts";

const QUESTIONS = {
  waiting: {
    ask: "Is something now waiting on the user, or broken in their work?",
    yes: "The user has to act: fix a failure or conflict, answer a question, review, or make requested changes. Or something serious is happening, such as an outage",
    no: "Nothing is needed from the user: praise, thanks, approval, optional suggestions, or news such as a merge",
  },
  asks: {
    ask: "Does a comment ask the user a question that needs an answer?",
    yes: "Someone wants to know something from the user, in any language",
    no: "There is no comment, or it only states, praises or suggests something",
  },
  serious: {
    ask: "Does the title or a comment report a serious problem in a product people use?",
    yes: "Something like an outage, crash, lost data, a security hole or errors for users",
    no: "A feature idea, a small fix, a typo, ordinary work or a conversation",
  },
};
// Set by trying real answers from Prism on about 30 updates.
const LIMITS = { waiting: 0.5, asks: 0.45, serious: 0.7 };

export type Triage = (userId: string, item: Item, changes: Change[], login: string) => Promise<boolean>;

/** Decides whether a change should reach the user at once. If that can't be decided, it should. */
export function createTriage(decide: Decide, settings: SettingsStore, logError: (what: string, error: unknown) => void): Triage {
  return async (userId, item, changes, login) => {
    try {
      if ((await settings.get(userId)).alertStyle === "everything") return true;
      const said = changes.flatMap((change) => change.said ?? []);
      const answers = await decide({
        item: `${item.type === "pr" ? "Pull request" : "Issue"} "${item.title}". ` +
          (item.author?.login.toLowerCase() === login.toLowerCase() ? "The user opened it." : "Someone else opened it. The user watches it."),
        update: changes.map(({ short, detail }) => (detail ? `${short}. ${detail}` : short)),
        ...(said.length && { comments: said }),
      }, QUESTIONS);
      return (Object.keys(LIMITS) as (keyof typeof LIMITS)[]).some((id) => answers[id] >= LIMITS[id]);
    } catch (error) {
      logError("triage", error);
      return true;
    }
  };
}

export const SUMMARY_AFTER_HOURS = 3;
const MAX_SHOWN = 12;

/** Turns alerts that have waited long enough into one summary for each user. */
export async function releaseSummaries(transaction: Transaction, asUser: AsUser, now = new Date()): Promise<void> {
  const due = new Date(now.getTime() - SUMMARY_AFTER_HOURS * 3_600_000);
  const users = await transaction((query) => query("select distinct user_id from cards where held and created_at <= $1", [due]));
  for (const { user_id: userId } of users) {
    await asUser(userId, async (query) => {
      const cards: Card[] = (await query("select card from cards where user_id = $1 and held order by id for update", [userId])).map((row) => row.card);
      if (!cards.length) return;
      // Their keys stay, so none of these changes can be reported again.
      await query("update cards set held = false, sent_at = now() where user_id = $1 and held", [userId]);
      await addCard(query, userId, cards.length === 1 ? cards[0]! : summaryCard(cards));
    });
  }
}

function summaryCard(cards: Card[]): Card {
  return {
    title: `☕ ${cards.length} GitHub updates that could wait`,
    lines: [
      ...cards.slice(0, MAX_SHOWN).map(({ title, url, lines }) => [`[${title}](${url})`, ...lines.map((line) => `- ${line}`)].join("\n")),
      ...(cards.length > MAX_SHOWN ? [`And ${cards.length - MAX_SHOWN} more.`] : []),
    ],
  };
}

const STYLES = {
  important_first: `important ones at once, the rest in one summary after ${SUMMARY_AFTER_HOURS} hours`,
  everything: "every one at once",
};

export const createAlertTools = (settings: SettingsStore): Toolset => ({
  definitions: [
    defineTool("set_alert_style", "Change how GitHub alerts arrive. Only when the user asks for more, fewer or instant alerts.", {
      style: { type: "string", enum: ALERT_STYLES, description: `important_first: ${STYLES.important_first}. This is the default. everything: ${STYLES.everything}.` },
    }, ["style"]),
  ],
  async run(userId, _, { style }) {
    if (!ALERT_STYLES.includes(style)) return { problem: `Use one of: ${ALERT_STYLES.join(", ")}.` };
    await settings.change(userId, { alertStyle: style });
    return { changed: `GitHub alerts now arrive: ${STYLES[style as keyof typeof STYLES]}.` };
  },
  describe: async (userId) => `GitHub alerts arrive: ${STYLES[(await settings.get(userId)).alertStyle]}.`,
});
