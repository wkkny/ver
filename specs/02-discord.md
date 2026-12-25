# 02: Discord bot

Status: draft for review. Depends on [01](01-foundation.md).

## Behaviour

**First message**

> **You:** hi
> **Ver:** Hi, I'm Ver. I do the boring half of your day so you stop putting it off. Let's connect GitHub first. **[Connect GitHub]**

**After connecting**

> **Ver:** Connected. Try "watch my PRs in my-app".
> When would you like a daily briefing? **[8:00am] [9:00am] [9:00pm] [Another time] [No briefing]**

The time is saved now. The briefing itself arrives with spec 04.

**Normal chat**

> **You:** kaunse PRs mere liye ruke hain?
> **Ver:** 2 PRs tumhare review ka wait kar rahe hain: …

**Help**

> **You:** what can you do?
> **Ver:** A short list of examples that work today, not future features.

## Rules

- **D1.** Ver responds only in DMs. Messages in servers are ignored.
- **D2.** Text, audio, photos and PDFs. See [08](08-voice-messages.md) for audio and [12](12-documents.md) for documents. For other attachments, Ver says what it can use.
- **D3.** Ver shows "typing" while it works.
- **D4.** One user's messages are handled in order. Different users don't wait for each other.
- **D5.** Replies are short. Anything over Discord's message limit is split at a paragraph, never mid-word.
- **D6.** Alerts are cards with a title, one or two lines, a link and up to 4 buttons.
- **D7.** After a tap, the card shows the result, and the used buttons and menus disappear. Links and choices that still work stay. An action can't run twice.
- **D11.** Ver edits old reminder cards itself. When a reminder is finished or deleted in another way, such as by typing "ho gaya", or a newer card replaces it, the old card's buttons disappear.
- **D8.** Ver replies in the language of the user's latest message ([10](10-languages.md)). Names, code and titles are not translated.
- **D9.** Text from outside, such as PR titles, can never ping anyone.
- **D10.** When a reply lists things the user can act on, it has buttons or a dropdown for that: finish or delete reminders, stop watching, unmute, or explain failed checks. Using one works once and shows the result.
- **D11.** Ver reacts to a message with one emoji when a friend would: news, a win, thanks, a joke, a feeling, or something the user is about to do. Greetings, questions and requests get none. A reaction never means that something was done, and a failed one never blocks the reply.

## When things go wrong

| Problem | What happens |
|---|---|
| Ver was offline and missed a DM | It answers messages less than 1 hour old. For older ones, it says once that it was offline |
| The user blocks DMs | Ver stops trying after 3 failures |
| An expired approval is tapped | "This one expired, so nothing was sent. Want me to prepare it again?" |
| The same message arrives twice | It is handled once |

## To test first

Can Ver send the first DM to someone who only added it to their account, without sharing a server? If not, setup includes joining the Ver server.

## Done when

- [ ] "hi" from a new invited user starts the setup above.
- [ ] The chosen briefing time is saved, including a typed one such as "7:45 in the morning".
- [ ] A Hinglish question gets a Hinglish answer, and an English one gets English.
- [ ] Two quick messages from one user are answered in order.
- [ ] A 5,000-character reply arrives complete and readable.
- [ ] A PR titled `@everyone` pings nobody.
- [ ] Tapping a button twice acts once.
- [ ] Ver says nothing in a server channel, even when mentioned.
- [ ] A DM sent during a 5-minute outage is answered when Ver returns.
