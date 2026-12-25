# Ver

A personal agent that does the boring half of your day, so you stop putting it off.

Ver watches your GitHub work and email, prepares the next step, and asks for one tap to finish it. It also reminds you about the things you keep forgetting. Chat with it on Discord, or talk to it from your Mac.

Built with [Sarvam](https://www.sarvam.ai) for the Sarvam hackathon, December 25-30, 2026. Track: **Stop Procrastinating**.

## Status

Working today: chat with Ver by Discord DM, in English, Hinglish or 10 Indian languages. Type or send a voice message, and ask to hear any reply. Ask for a reminder, and Ver follows up until it's done, or until you say "ho gaya". Send a photo or PDF of a bill or notice, and Ver sets reminders from the dates in it. Connect GitHub, and Ver watches the PRs and issues you ask it to, alerts you at once when something needs you, sums up the rest later, and explains failed checks. It also drafts PR reviews, issues and comments, and posts them only when you tap. Features are described in [`specs/`](specs/00-overview.md) before we build them.

## Sarvam products Ver uses

| Product | What it does in Ver | Code |
|---|---|---|
| Sarvam 105B | Understands messages, calls Ver's tools, writes replies, reviews PRs and explains failed checks | [`src/sarvam.ts`](src/sarvam.ts), [`src/agent.ts`](src/agent.ts), [`src/github/drafts.ts`](src/github/drafts.ts) |
| Saaras v4 (speech to text) | Understands voice messages and audio files, in any language it supports. Up to 30 seconds at once, longer ones as a batch job | [`src/speech-to-text.ts`](src/speech-to-text.ts) |
| Bulbul v4 Flash (text to speech) | Reads a reply aloud as a voice message when you say "read it to me", in 11 languages. It can also do that for every reply | [`src/text-to-speech.ts`](src/text-to-speech.ts) |
| Language identification | Tells which language and script you write in, so Ver answers in the same one | [`src/translate.ts`](src/translate.ts) |
| Mayura | Rewrites a reply that came out in the wrong language | [`src/translate.ts`](src/translate.ts) |
| Sarvam Translate | Writes drafts in any of India's 22 scheduled languages, such as a message to your landlord | [`src/language-tools.ts`](src/language-tools.ts) |
| Sarvam Prism (Decisions API) | Decides which GitHub alerts are worth interrupting you for, whether "ho gaya" means a reminder is done, and whether a reply claims something Ver never did | [`src/github/triage.ts`](src/github/triage.ts), [`src/reminders/replies.ts`](src/reminders/replies.ts), [`src/claims.ts`](src/claims.ts) |
| Document AI (Extract) | Reads a photo or PDF of a bill or notice, and finds what you have to do, by when and for how much | [`src/documents.ts`](src/documents.ts) |
| Token Factory (Gemma 4 31B) | Takes over in the middle of a reply when Sarvam 105B is slow or down | [`src/sarvam.ts`](src/sarvam.ts) |
| Transliteration | Switches between a language's own script and Latin letters, for reading and for speech | [`src/translate.ts`](src/translate.ts) |

### Languages

Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu, plus English and Hinglish. All of them work in chat, voice messages, voice replies, cards and buttons. The translated phrases are in [`locales/`](locales).

## Run it

You need Node 26, pnpm, a Discord bot token, a Sarvam API key and a Postgres 16+ database, such as a free one from [Neon](https://neon.com).

```sh
pnpm install
cp .env.example .env   # then fill it in
pnpm start
```

You also need a [GitHub App](https://github.com/settings/apps/new) with **Enable Device Flow** on, webhooks off, read-only access to Actions, Checks, Commit statuses and Contents, and **read and write** access to Issues and Pull requests. After changing permissions, accept them under [your installed apps](https://github.com/settings/installations). Install it on the repos Ver may see.

Ver creates and updates its database tables when it starts. Run only one copy at a time, or people get double replies.

Run the checks with `pnpm typecheck` and `pnpm test`.
