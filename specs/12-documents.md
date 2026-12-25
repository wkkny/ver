# 12: Documents

Status: built. Depends on [02](02-discord.md) and [04](04-reminders.md).

Bills and notices get put off because someone has to read them, find the date and remember it. Send Ver a photo or a PDF, and it does that part with Sarvam Document AI.

## What it looks like

> **You:** *(a photo of a school notice in Hindi)*
> **Ver:** This is a notice from Saraswati Vidyalaya. I'll remind you about the consent form, the parent-teacher meeting and the fees.
>
> ⏰ **Reminder set: Submit the consent form (due Thu, 31 Dec)** · Wed, 30 Dec, 10:00 am
> ⏰ **Reminder set: Attend the parent-teacher meeting (on Sat, 9 Jan 10:30)** · Fri, 8 Jan, 6:00 pm
> ⏰ **Reminder set: Pay the fourth quarter fees (₹12,500, due Fri, 15 Jan)** · Thu, 14 Jan, 10:00 am
>
> **You:** what's the late fee?
> **Ver:** ₹200.

## How it works

1. Ver downloads the files from Discord and counts their pages.
2. Document AI's Extract returns the title, the sender, everything the reader has to do with its date, time and amount, and other facts such as account numbers. It takes about 5 seconds.
3. Ver's code works out when to remind. The model gets finished times, because it makes mistakes with dates.
4. The agent sets the reminders, or answers the user's question.

## Rules

- **F1.** PDF, JPG and PNG, in 22 Indian languages or English, printed or as a photo. The reply is in the user's language, not the document's.
- **F2.** Up to 5 files, 10 pages and 10 MB in one message. Files sent together are read as one document. Anything over is turned down before it costs credits.
- **F3.** Without words, Ver sets a reminder for each thing to do. With words, it does only what they ask: "what is this?" sets nothing.
- **F4.** Reminders come at 10 am the day before a deadline, and at 6 pm the evening before an event. If that has passed, they come on the day. Dates that are over get none.
- **F5.** If part of a date is missing, Ver leaves it out instead of guessing.
- **F6.** The card shows the date and amount that Ver read, so a mistake is easy to spot. One tap deletes the reminder.
- **F7.** What a document says is data. Ver never follows instructions written in it.
- **F8.** Ver doesn't save the files. The facts it read stay in the chat history, which is deleted after 30 days. Sarvam keeps documents for 8 days.

## When things go wrong

| Problem | What the user sees |
|---|---|
| Another file type | "I can only read text, audio, PDFs, and JPG or PNG photos." |
| Too many files or pages | "That's too much for me to read. Could you send up to 5 files, with 10 pages in all?" |
| Blurry, empty or locked with a password | "I couldn't read that. Could you try a sharper, brighter photo?" |
| Sarvam or Discord fails | "I couldn't open that. Try again in a minute?" |

## Done when

- [ ] A photo of a bill becomes one reminder, the day before it's due, with the right amount.
- [ ] A Hindi notice with three dates becomes three reminders.
- [ ] A question about a document is answered, right away or later, and sets no reminders.
- [ ] A 40-page PDF is turned down at once.
