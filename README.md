# Ver

A personal agent that does the boring half of your day, so you stop putting it off.

Ver watches your GitHub work and email, prepares the next step, and asks for one tap to finish it. It also reminds you about the things you keep forgetting. Chat with it on Discord, or talk to it from your Mac.

Built with [Sarvam](https://www.sarvam.ai) for the Sarvam hackathon, December 25-30, 2026. Track: **Stop Procrastinating**.

## Status

Working today: chat with Ver by Discord DM, in English or Hinglish. Ask for a reminder, and Ver follows up until it's done. Connect GitHub, and Ver watches the PRs and issues you ask it to, alerts you when something changes, and explains failed checks. Features are described in [`specs/`](specs/00-overview.md) before we build them.

## Run it

You need Node 26, pnpm, a Discord bot token, a Sarvam API key and a Postgres 16+ database, such as a free one from [Neon](https://neon.com).

```sh
pnpm install
cp .env.example .env   # then fill it in
pnpm start
```

You also need a [GitHub App](https://github.com/settings/apps/new) with **Enable Device Flow** on, webhooks off, and read-only access to Actions, Checks, Commit statuses, Contents, Issues and Pull requests. Install it on the repos Ver may see.

Ver creates and updates its database tables when it starts. Run only one copy at a time, or people get double replies.

Run the checks with `pnpm typecheck` and `pnpm test`.
