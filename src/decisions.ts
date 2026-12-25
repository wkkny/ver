import { SarvamError, type SarvamRequest } from "./sarvam.ts";

/** A yes or no question, with what each answer means. */
export type Question = { ask: string; yes: string; no: string };
/** Answers every question about `state` with the probability of yes, from 0 to 1. */
export type Decide = <Id extends string>(state: object, questions: Record<Id, Question>) => Promise<Record<Id, number>>;

/** Asks Sarvam Prism, which returns probabilities instead of text. It takes about a tenth of a second. */
export function createDecider(request: SarvamRequest): Decide {
  return async (state, questions) => {
    const entries = Object.entries<Question>(questions);
    const result = await request("/v2/systemone", {
      model: "sarvam-prism", state,
      questions: Object.fromEntries(entries.map(([id, { ask, yes, no }]) => [id, { type: "noul", instructions: ask, criteria: { true: yes, false: no } }])),
    }, { timeoutMs: 8_000 });
    return Object.fromEntries(entries.map(([id]) => {
      const answer = result?.answers?.[id]?.noul;
      if (typeof answer !== "number") throw new SarvamError("No decision");
      return [id, answer];
    })) as any;
  };
}
