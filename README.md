# Ver

A personal agent that does the boring half of your day, so you stop putting it off.

Ver watches your GitHub work and email, prepares the next step, and asks for one tap to finish it. It also reminds you about the things you keep forgetting. Chat with it on Discord, or talk to it from your Mac.

Built with [Sarvam](https://www.sarvam.ai) for the Sarvam hackathon, December 25-30, 2026. Track: **Stop Procrastinating**.

## Status

Working today: chat with Ver by Discord DM, in English or Hinglish. Features are described in [`specs/`](specs/00-overview.md) before we build them.

## Run it

You need Node 26, pnpm, a Discord bot token and a Sarvam API key.

```sh
pnpm install
cp .env.example .env   # then fill it in
pnpm start
```

Run the checks with `pnpm typecheck` and `pnpm test`.
