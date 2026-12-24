# 04: Reminders, daily briefing, Hacker News

Status: reminders are ready for review. The daily briefing and Hacker News are still to write. Depends on [01](01-foundation.md) and [02](02-discord.md).

## Reminders

### Behaviour

**Setting one**

> **You:** remind me to pay the electricity bill tomorrow at 9
> **Ver:** ⏰ **Reminder set**
> Pay the electricity bill
> Sat 26 Dec, 9:00 am
> If you don't tap Done, I'll remind you every hour, up to 3 more times. That's my suggestion.
> **[Change how often I follow up ▾] [Delete]**

**When it's due**

> ⏰ **Pay the electricity bill**
> **[Done] [In 1 hour] [Another time ▾]**

**Following up**

> ⏰ **Still waiting: Pay the electricity bill**
> Reminder 2 of 4

**Manage**

> "What are my reminders?" · "Done with the bill" · "Move the bill to Monday" · "Every weekday at 9, remind me to plan my day" · "Delete the bill reminder"

### Rules

- **R1.** A reminder is active until the user says it's done or deletes it.
- **R2.** Ver suggests how often to follow up, based on the task, and starts with that. The user can change it with a tap or in words.
- **R3.** Follow-ups can be 5 minutes to 7 days apart, up to 10 times.
- **R4.** After the last follow-up, Ver says so and stops. The reminder stays on the list as overdue.
- **R5.** Reminders can repeat every day, weekday, week or month. The next one starts fresh, even if the last wasn't done.
- **R6.** Times are India time. A time that has passed is never accepted.
- **R7.** "In 1 hour" counts from the tap. "Tomorrow" means the same time tomorrow. Follow-ups start again after that.
- **R8.** Reminders are sent by ordinary code. They work when Sarvam is down and cost no credits.
- **R9.** Up to 50 active reminders per user.
- **R10.** Finished reminders are deleted after 30 days.

### When things go wrong

| Problem | What happens |
|---|---|
| Ver was offline when it was due | It's sent when Ver returns, with the time it was due. Missed follow-ups are not sent in a burst |
| Ver was offline for several repeats | One message, not one for each |
| Done is tapped on an old card of a repeating reminder | The current one isn't touched, and the card says so |
| The user blocks DMs | Reminders wait until the user writes again |

### Done when

- [ ] A reminder arrives within 30 seconds of its time.
- [ ] Ignoring it brings the chosen follow-ups, then they stop.
- [ ] Tapping Done stops them. Tapping twice acts once.
- [ ] A restart neither loses nor repeats a reminder.
- [ ] A monthly reminder on the 31st arrives on the last day of shorter months.
- [ ] Creating, listing, moving, finishing and deleting work in English and Hinglish.
- [ ] User A can't see or change user B's reminders.
- [ ] Disconnecting GitHub leaves reminders alone.
