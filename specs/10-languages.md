# 10: Languages

Status: built. Depends on [02](02-discord.md), [08](08-voice-messages.md) and [09](09-voice-replies.md).

People put things off less when they can say them the way they think them.

## Behaviour

> **You:** நாளை காலை 9 மணிக்கு bill கட்ட நினைவூட்டு
> **Ver:** The reply, the reminder card, its buttons and every follow-up are in Tamil.

> **You:** yaar kal gym jaane ka reminder laga de
> **Ver:** Kal subah 7 baje gym jaane ka reminder lag gaya hai.

> **You:** always reply to me in Bengali · match my language again

> **You:** write a message to my landlord in Kannada saying the rent will be two days late
> **Ver:** The Kannada message, ready to copy

## Languages

English, Hinglish, and 10 Indian languages: Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu. They work in chat, cards, buttons, voice in and voice out. Each can also be written in Latin letters, such as "naalai kaalai 7 manikku".

Drafts for other people can be in any of India's 22 scheduled languages.

## Sarvam

| Product | Used for |
|---|---|
| Language identification | Telling which language and script a message is in, such as Hinglish from English or Marathi from Hindi |
| Mayura | Rewriting a reply when Sarvam 105B answered in the wrong language |
| Sarvam Translate | Drafts the user asks for in another language |
| Transliteration | Latin letters for people who type that way, and the language's own script for Bulbul to read out |
| Sarvam 105B | Translating Ver's cards and buttons, once, into `locales/` |

## Rules

- **L1.** Ver replies in the language and script of the user's latest message. For voice messages, Saaras says which language it was.
- **L2.** Messages of one or two words, such as "ok", don't change the language. Repo names, links and code are ignored.
- **L3.** The user can choose one language for good, and go back.
- **L4.** The model is told which language to use. Its reply is then checked, and translated if it's wrong. Checking costs nothing in most cases.
- **L5.** Cards, buttons and errors are translated by ordinary code from stored phrases. So reminders and alerts arrive in the user's language even when Sarvam is down, and cost no credits.
- **L6.** Names, repo names, PR titles, code and the user's own words are never translated.
- **L7.** People who write another language than Hindi in Latin letters get replies like that, but English cards.

## When things go wrong

| Problem | What happens |
|---|---|
| Language detection fails | The script of the message decides, then the last language used, then English |
| Translation fails | The reply is sent as the model wrote it |
| A phrase has no translation | It is shown in English. A test fails if any phrase is missing |

## Changing phrases

Edit `PHRASES` in `src/phrases.ts`, then run `node --env-file=.env scripts/translate-phrases.ts`. It only fills in what's missing, so corrections made by hand stay.

## Done when

- [ ] A reminder set in each language gets its reply, card and follow-ups in that language.
- [ ] "delete my mom reminder", after a chat in Hinglish, is answered in English.
- [ ] "Always reply in Tamil" holds until the user changes it.
- [ ] A draft in a third language arrives untouched.
- [ ] With Sarvam unreachable, a due reminder still arrives in the user's language.
