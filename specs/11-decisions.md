# 11: Quick decisions

Status: built. Depends on [03](03-github-watch.md) and [04](04-reminders.md).

Some choices need a judgement, not a sentence. Sarvam Prism answers yes-or-no questions with a probability, in about a tenth of a second, for almost nothing. Ver uses it to interrupt less, and to believe you when you say you did it.

## Which alerts can wait

> ✋ **bob asked for changes on #42 "Fix login"** arrives at once.
>
> "Nice work!", an approval and a merge arrive together later:
> ☕ **3 GitHub updates that could wait**

- Prism sees the item's title, who opened it, what changed and what the comments say. It answers three questions: is something waiting on the user, does a comment ask them a question, and is it a serious problem?
- If any answer is a likely yes, the alert is sent at once. The rest wait for one summary, 3 hours after the first of them.

## Saying it's done

> ⏰ **Pay the electricity bill**
>
> **You:** bhar diya
> **Ver:** ✅ Done! **Pay the electricity bill** **[Not done yet]**

- Prism compares the message with every reminder sent in the last 12 hours. It understands any of Ver's languages, typed or spoken.
- If exactly one reminder is clearly finished and the message asks for nothing else, Ver finishes it at once, without asking Sarvam 105B.
- Anything less clear, such as "done" when two reminders are waiting, goes to the agent as usual. "Both" or "all done" finishes them all, and each can be undone from a menu. The agent is told which reminders are waiting, so it can finish one or ask which.

## Checking what Ver says

The model sometimes writes "your reminder is moved" without moving it, most often in languages other than English. When no tool ran, Prism reads the draft reply. If it says something was done or looked up, the model has to do it now, or write a reply that doesn't claim it.

## Rules

- **P1.** When Prism fails or the answer is missing, the alert is sent at once, and the message goes to the agent. A draft reply that can't be checked goes back to the model once. Nothing is lost.
- **P2.** "Send me every GitHub update" turns summaries off, and "only interrupt me for important things" turns them on. They are on by default.
- **P3.** A finished reminder can be undone with one tap. It then follows up again as before.
- **P4.** An alert in a summary is never sent again on its own.
- **P5.** Muted alerts stay muted. They never reach Prism.
- **P6.** The limits for each question were set by trying real answers: see `LIMITS` in `src/github/triage.ts`.

## Done when

- [ ] "Move my rent reminder to 2 January" in Tamil moves it, and only then says so.
- [ ] A comment that asks the user something arrives within 2 minutes, in English and Hinglish.
- [ ] "LGTM" and a merge arrive in one summary.
- [ ] "ho gaya" after one reminder finishes it. After two, Ver asks which one.
- [ ] "Not done yet" brings the reminder back.
- [ ] With Sarvam unreachable, every alert still arrives.
