import type { Decide } from "./decisions.ts";

/** Tells whether a reply says that something was done or looked up. */
export type ReadClaim = (reply: string) => Promise<boolean>;

// The common ways to say it in English and Hinglish. These don't need a question to Prism.
const OBVIOUS = /\b(set|done|added|created|deleted|removed|cancell?ed|muted|unmuted|stopped|watching|moved|changed|updated|remind(er)?|nudge|alert|ho gay[ai]|kar diy[ai]|kar dung[ai]|laga diya|hata diya)\b/i;

const QUESTIONS = {
  action: {
    ask: "Does the assistant say in `reply` that it has done, or will now do, something for the user in an app, such as setting, changing, deleting or finishing a reminder, or watching or muting something on GitHub?",
    yes: "It says something was set, changed, moved, deleted, marked done, muted or watched, or that it will remind the user",
    no: "It only chats, explains, gives advice, asks a question, or says it could not do something",
  },
  lookup: {
    ask: "Does the assistant state in `reply` which reminders, pull requests, issues or failed checks the user has right now?",
    yes: "It names or counts the user's own reminders, PRs, issues or checks, or says there are none",
    no: "It doesn't say what the user has, or only says what it can help with",
  },
};
const LIMIT = 0.5;

/** Reads replies in every language, so Ver can't claim something it never did. */
export function createClaimReader(decide: Decide): ReadClaim {
  return async (reply) => {
    if (OBVIOUS.test(reply)) return true;
    const { action, lookup } = await decide({ reply: reply.slice(0, 2_000) }, QUESTIONS);
    return action >= LIMIT || lookup >= LIMIT;
  };
}
