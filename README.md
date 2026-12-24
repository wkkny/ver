# Ver

A personal agent that does the boring half of your day, so you stop putting it off.

Ver watches your GitHub work and email, prepares the next step, and asks for one tap to finish it. It also reminds you about the things you keep forgetting. Chat with it on Discord, or talk to it from your Mac.

Built with [Sarvam](https://www.sarvam.ai) for the Sarvam hackathon, December 25-30, 2026. Track: **Stop Procrastinating**.

## Status

Working today: chat with Ver by Discord DM, in English or Hinglish. Features are described in [`specs/`](specs/00-overview.md) before we build them.

## Run it

You need Node 26, pnpm, a Discord bot token, a Sarvam API key and a Postgres 16+ database, such as a free one from [Neon](https://neon.com).

```sh
pnpm install
cp .env.example .env   # then fill it in
pnpm start
```

Ver creates and updates its database tables when it starts. Run only one copy at a time, or people get double replies.

Run the checks with `pnpm typecheck` and `pnpm test`.
