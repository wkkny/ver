# 03: GitHub watching

Status: draft for review. Depends on [01](01-foundation.md) and [02](02-discord.md).

## Behaviour

**Start watching**

> **You:** watch my PRs in my-app
> **Ver:** Watching PRs in `my-app` that you opened or that need your review. 3 are open now. I'll tell you about reviews, comments, failed checks and merge conflicts.

**An alert**

> ❌ **Checks failed on #42 "Fix login"**
> 1 of 6 checks failed: `unit-tests`
> **[Open] [Explain] [Mute ▾]**

**Explain**

> **Ver:** Two tests in `auth.test.ts` expect a redirect, but the login page now returns an error for expired sessions. The change in `session.ts` is the likely cause.

**Manage**

> "What are you watching?" · "Mute my-app until tomorrow" · "Stop watching issue 18" · "What needs me today?"

## What can be watched

| Request | Covers |
|---|---|
| "my PRs" in a repo, or everywhere | Open PRs I opened or am asked to review, including new ones |
| "everything in `my-app`" | All open PRs and issues in that repo |
| One PR or one issue | Just that item, until it closes |
| "new issues labelled bug" | New issues in a repo with that label |

"Everywhere" means the repos where the user has installed the GitHub App.

## What triggers an alert

| PRs | Issues |
|---|---|
| New PR in a watched repo | New issue matching the watch |
| Review submitted | New comment |
| My review is requested | Assigned to me |
| New comment | Closed or reopened by someone else |
| Checks finished with a failure | |
| Checks pass again after a failure | |
| Merge conflict appears | |
| Merged, closed or reopened by someone else | |

## Rules

- **G1.** Nothing is watched until the user asks.
- **G2.** Starting a watch records the current state. Only later changes cause alerts.
- **G3.** Never alert users about their own actions.
- **G4.** Comments from bots don't cause alerts. Failed checks still do.
- **G5.** Changes to the same item found in one check are combined into one message.
- **G6.** Failed checks are reported once per commit, after all checks have finished.
- **G7.** If two watches cover the same item, the user gets one alert.
- **G8.** While muted, alerts are held back. When the mute ends, Ver gives one summary of what changed.
- **G9.** When an individually watched PR or issue closes, that watch ends, and Ver says so.
- **G10.** If the repo name is unclear, Ver offers the closest matches as buttons.
- **G11.** Up to 20 watches per user.
- **G12.** Alerts are written by ordinary code. Sarvam Prism decides which can wait for a summary ([11](11-decisions.md)).
- **G13.** **Explain** uses the relevant part of the failed check's log. If the log isn't available, Ver says so and doesn't guess.

## Connecting GitHub

- A GitHub App. The user chooses which repos it can see, then signs in, so access never exceeds their own.
- Asking for something from GitHub before connecting gets a **[Connect GitHub]** button. The sign-in code is created only when it's tapped, because a new code cancels the last one.
- Read-only permissions: checks, commit statuses, actions, contents, metadata.
- Write access to issues and pull requests, only for drafts the user approves ([06](06-approvals.md)).

## Checking for changes

Every 60 seconds, for each user with active watches. Ver polls because it starts out on a computer with no public address for GitHub to send events to.

## When things go wrong

| Problem | What happens |
|---|---|
| GitHub is down | Wait longer between tries, up to 15 minutes. Tell the user once, after 30 minutes |
| Ver was offline | Compare with the last saved state and send one combined message per item |
| Access was removed | Pause the affected watches and send one message with **[Reconnect]** |
| Merge status isn't known yet | Wait for the next check. Never report a conflict on a guess |
| Rate limit reached | Slow down. Tell the user only if alerts will be over 10 minutes late |

## Done when

- [ ] "Watch my PRs in my-app" confirms the repo and the number of open PRs.
- [ ] Nothing from before the watch started causes an alert.
- [ ] A failed check produces exactly one DM within 2 minutes of the checks finishing.
- [ ] The user's own comment causes no alert. Someone else's causes one.
- [ ] A review and two comments within a minute arrive as no more than two messages.
- [ ] After a restart, no alert is repeated.
- [ ] Changes made while Ver was offline are reported when it returns.
- [ ] Mute, list and stop work in English and Hinglish.
- [ ] Two users watching the same repo each get their own alert.
- [ ] A user who loses access to a private repo gets no more of its updates.
- [ ] **Explain** names the real cause on 3 prepared failures.
