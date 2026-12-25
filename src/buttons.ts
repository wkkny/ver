import { claimControl, closeCard, isListItem, releaseControl, withoutControls, type Card, type Outbox } from "./cards.ts";
import { limitReached, type ChatStore } from "./chat-store.ts";
import type { AsUser } from "./db.ts";
import type { Connections } from "./github/connection.ts";
import { explainFailure, loadEvidence, NO_LOG } from "./github/explain.ts";
import type { GitHubTools } from "./github/tools.ts";
import { mute, stopWatches, unmute } from "./github/watches.ts";
import type { KeyedQueue } from "./queue.ts";
import { describeFollowUp, type Reminders } from "./reminders/reminders.ts";
import type { Chat } from "./sarvam.ts";
import { localize } from "./phrases.ts";
import type { SettingsStore } from "./settings.ts";
import { inIndia } from "./time.ts";

export type Tap = {
  userId: string;
  cardId: string;
  index: number;
  /** Redraws the card without the used controls, and an optional line about the result. */
  update: (card: Card, used: number[], result?: string) => Promise<void>;
  reply: (text: string) => Promise<void>;
};

type Options = {
  asUser: AsUser;
  invited: ReadonlySet<string>;
  connections: Connections;
  github: GitHubTools;
  reminders: Reminders;
  store: ChatStore;
  settings: SettingsStore;
  chat: Chat;
  dailyLimit: (userId: string) => number;
  exclusive: KeyedQueue;
  logError: (what: string, error: unknown) => void;
};

const GONE = "This one is already finished, deleted or replaced by a newer reminder.";

/** Handles a tapped button or a picked menu option. The card is looked up as the user who tapped, so nobody can use another user's card. */
export function createButtonHandler({ asUser, invited, connections, github, reminders, store, settings, chat, dailyLimit, exclusive, logError }: Options) {
  return async ({ userId, cardId, index, update, reply }: Tap): Promise<void> => {
    if (!invited.has(userId)) return;
    const claimed = await claimControl(asUser, userId, cardId, index);
    if (!claimed) return;
    const { action, card, tapped: used } = claimed;
    /** For a card that has done its job: nothing on it can be tapped any more. A list keeps its other items. */
    const finish = async (result: string) => {
      if (isListItem(card, index)) return update(card, used, result);
      await closeCard(asUser, userId, cardId);
      await update(withoutControls(card), used, result);
    };
    try {
      switch (action.type) {
        case "connect":
          await exclusive(userId, () => connections.begin(userId));
          return await update(card, used);
        case "disconnect":
          await exclusive(userId, () => connections.disconnect(userId));
          return await finish("Disconnected. Your GitHub data is deleted from Ver.");
        case "mute": {
          const until = new Date(Date.now() + (action.minutes ?? 1440) * 60_000);
          await mute(asUser, userId, action.repo, action.number, until);
          return await update(card, used, `${action.number ? "Muted" : `${action.repo} muted`} until ${inIndia(until)}.`);
        }
        case "unmute":
          await unmute(asUser, userId, action.repo, action.number || undefined);
          return await update(card, used, "Unmuted. Anything held back arrives in a minute.");
        case "stop_watch":
          await stopWatches(asUser, userId, [action.id]);
          return await update(card, used, "Stopped watching.");
        case "follow_up": {
          const changed = await reminders.change(userId, action.id, { followUp: action.followUp });
          return changed ? await update(card, used, `I'll remind you ${describeFollowUp(changed.followUp)}.`) : await finish(GONE);
        }
        case "reminder_done": {
          const finished = await reminders.finish(userId, action.id, action.due);
          return await finish(!finished ? GONE : finished.next ? `Done! Next: ${inIndia(finished.next)}.` : "Done! 🎉");
        }
        case "reminder_reopen": {
          const next = await reminders.reopen(userId, action.id, action.due);
          return await finish(next ? `I'll remind you ${inIndia(next)}.` : GONE);
        }
        case "reminder_delete": {
          const [removed] = await reminders.remove(userId, [action.id]);
          return await finish(removed ? "Reminder deleted." : GONE);
        }
        case "snooze": {
          const until = await reminders.snooze(userId, action.id, action.due, action.minutes);
          return await finish(until ? `I'll remind you ${inIndia(until)}.` : GONE);
        }
        case "watch": {
          const result: any = await github.startPicked(userId, action.request);
          return await update(card, used, result.problem ?? `Watching ${result.started}. ${result.open_now} open now.`);
        }
        case "post": {
          const result = await github.post(userId, action);
          const shown = result.url ? { ...card, buttons: [...(card.buttons ?? []), { label: "Open", url: result.url }] } : card;
          if (!result.closed) {
            await releaseControl(asUser, userId, cardId, index);
            return await update(shown, used.filter((i) => i !== index), result.text);
          }
          // It is on GitHub now. An error while redrawing the card must not offer to post it again.
          return await closeCard(asUser, userId, cardId).then(() => update(withoutControls(shown), used, result.text)).catch((error) => logError("button", error));
        }
        case "discard":
          return await finish("Discarded. Nothing was posted.");
        case "draft_review": {
          await update(card, used);
          const limit = dailyLimit(userId);
          if (!(await store.start(userId, limit))) return await reply(limitReached(limit));
          const result = await github.draftReview(userId, action.repo, action.number);
          if (result.problem) await reply(result.problem);
          return;
        }
        case "explain": {
          await update(card, used);
          const limit = dailyLimit(userId);
          const history = await store.start(userId, limit);
          if (!history) return await reply(limitReached(limit));
          const evidence = await exclusive(userId, async () => {
            const connection = await connections.get(userId);
            return connection && loadEvidence(connection.github, action.repo, action.number, action.checks);
          });
          const { language } = await settings.get(userId);
          return await reply(`**${localize(`Why checks failed on #${action.number}`, language)}**\n${evidence ? await explainFailure(chat, evidence, language ?? undefined) : localize(NO_LOG, language)}`);
        }
      }
    } catch (error) {
      logError("button", error);
      await releaseControl(asUser, userId, cardId, index);
      await update(card, used.filter((i) => i !== index), "That didn't work. Try again in a minute.");
    }
  };
}

export type StartChoice = "connect" | "reminder";

/** Handles the buttons on the welcome message, which is sent before the user has any saved cards. */
export const createStartHandler = ({ invited, store, connections, exclusive }: Pick<Options, "invited" | "store" | "connections" | "exclusive">) =>
  async (userId: string, choice: StartChoice, reply: (text: string) => Promise<void>): Promise<void> => {
    if (!invited.has(userId)) return;
    await store.ensureUser(userId);
    if (choice === "connect") await exclusive(userId, () => connections.begin(userId));
    else await reply('What should I remind you about, and when? For example: "pay the electricity bill tomorrow at 9".');
  };
