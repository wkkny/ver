# 00: Overview

Status: draft for review

## What it is

**Ver** is a personal agent that gets everyday tasks done for you. It finds what needs doing in your GitHub and email, does the preparation, and brings you finished work to approve.

The test for every feature: **after this, is something finished that wasn't before?**

Hackathon track: Stop Procrastinating, "Build an agent that gets everyday tasks done for you."

## Two ways to use it

| Discord bot | Mac app |
|---|---|
| Text and voice messages | Voice: hold a key and talk, hear the reply |
| Chat, alerts, briefings, reminders, approvals | Quick requests and spoken briefings |

Both use the same agent and data.

## Features

**The heart of it: Ver does the work, you approve it**
1. Email replies written and ready to send
2. Issues created from emails or a sentence in chat
3. PR reviews drafted and ready to post
4. Standing permissions for low-risk chores, such as labelling issues or archiving newsletters

**What feeds it: finding the work**

5. Watching PRs and issues, only when asked ([03](03-github-watch.md))
6. Gmail rundown
7. Reminders that follow up until the thing is done
8. A daily briefing, including what Ver did while you were away

**How you reach it**

9. Discord chat ([02](02-discord.md))
10. Mac app with hold-to-talk and spoken replies

**Extras:** Hacker News digest. Stretch goal: fix a failed check and open a draft PR.

**Not building:** merging PRs, deleting code or email, phone calls, controlling other apps, Discord voice calls, switching physical devices on or off.

## Specs

| Spec | Covers | Status |
|---|---|---|
| [01](01-foundation.md) | Users, data, privacy, the agent | In review |
| [02](02-discord.md) | Discord bot | In review |
| [03](03-github-watch.md) | GitHub watching | In review |
| [04](04-reminders.md) | Reminders, daily briefing, Hacker News | Reminders in review, rest to write |
| 05 | Gmail rundown | To write |
| [06](06-approvals.md) | Prepared work, approvals, standing permissions | GitHub drafts built, rest to write |
| 07 | Mac app | To write |
| [08](08-voice-messages.md) | Understanding voice messages | Built |
| [09](09-voice-replies.md) | Voice replies | Built |
| [10](10-languages.md) | Languages | Built |
| [11](11-decisions.md) | Urgent alerts and finished reminders | Built |
| [12](12-documents.md) | Reminders from photos and PDFs | Built |
| [13](13-backup-model.md) | A second model when the first one fails | Built |

## Decisions

| Topic | Decision |
|---|---|
| Timezone | India (IST) |
| Watching | Opt-in. Nothing is watched until the user asks |
| Briefing time | The user chooses, from suggested times or their own |
| Reminder repeats | The user chooses how many and how often. Ver suggests a setting for each reminder |
| Quiet hours | None. Alerts arrive when things happen, and can be muted |
| Changes to the outside world | Need a tap, unless the user gave a standing permission for that kind of chore |
| Approvals | Expire after 24 hours, and nothing is sent |
| Reply language | Matches the user: English, Hinglish or 10 Indian languages. The user can fix one |
| Email storage | Full emails are never stored |
| Chat history | Deleted after 30 days |

## Assumptions to confirm

- **A1.** Users during the hackathon: the owner plus up to 10 invited testers.
- **A2.** "My PRs" means PRs I opened and PRs waiting on my review.
- **A3.** Testers connect personal accounts, not work ones.
- **A4.** Comments from review bots don't cause alerts.

## Open questions

- **Q1.** When do submissions close, and what are the video rules?
- **Q2.** Do the rules require Sarvam's own models, or is any model on its platform allowed?
