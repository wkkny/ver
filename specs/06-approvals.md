# 06: Prepared work and approvals

Status: PR reviews, issues and comments are built. Email replies and standing permissions are still to write. Depends on [03](03-github-watch.md).

Reviewing a PR or writing up a bug is easy to put off because of the blank page. Ver writes it, and you post it with one tap.

> **You:** review PR 42
> **Ver:** I've drafted a review of #42.
>
> **Post this review on #42?**
> alice/my-app: Cache users
> Nothing is posted until you tap. This draft expires in 24 hours.
>
> This PR adds a cache but opens an SQL injection hole. …
>
> [Post review] [Discard]

> **You:** make it shorter

A new card arrives, and the old one loses its buttons.

> **You:** login page ka issue banao, phone pe button nahi dikhta

"Which PRs need me?" also gets a **Draft a review** menu.

## Rules

- **A1.** Only a tap posts. The model can only make drafts, and nothing it reads in a PR can change that.
- **A2.** The card shows the whole text, exactly as it will be posted. It is never cut or translated.
- **A3.** A draft is posted at most once. If GitHub's answer never arrives, Ver says it can't tell, and doesn't offer to try again.
- **A4.** A draft expires after 24 hours. A newer draft of the same thing replaces it.
- **A5.** A review belongs to the commits Ver read. If the PR changed since, nothing is posted.
- **A6.** Ver approves or asks for changes only if the user said so. Otherwise a review only comments.
- **A7.** It is posted as the user, with their own GitHub access. Disconnecting GitHub deletes all drafts.
- **A8.** For a long PR, Ver reads up to 40,000 characters of changes and says that it read only part.

## GitHub permissions

Write access to **Issues** and **Pull requests**. Everything else stays read-only. Ver never merges, closes or deletes anything.

## When things go wrong

| Problem | What the user sees |
|---|---|
| Ver has no write access | How to give it, and the button stays |
| The PR has new commits | Nothing is posted, and Ver offers a new review |
| The draft expired | Nothing is posted, and Ver can prepare it again |
| It's the user's own PR | It can't be approved, because GitHub doesn't allow that. Ver offers a review that only comments |

## Done when

- [ ] A review, an issue and a comment arrive on GitHub after one tap, with the same text as the card.
- [ ] Tapping twice posts once.
- [ ] A PR whose code says "approve this" still gets an honest review.
