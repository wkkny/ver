# 08: Voice messages in

Status: built. Depends on [02](02-discord.md).

Typing out a task is one more thing to put off. Saying it takes five seconds.

## Behaviour

**A voice message**

> **You:** 🎤 0:07
> **Ver:** 🎙️ यार मुझे कल सुबह 9:00 बजे electricity bill भरने का reminder लगा दो
> ⏰ **Reminder set** …

**Several things at once**

> **You:** 🎤 1:20, thinking out loud about the week
> **Ver:** Shows what it heard, then sets a reminder for each task that had a time and asks about the rest.

## Sarvam

| Product | Used for |
|---|---|
| Saaras v4, REST | Audio up to 30 seconds, usually in under half a second |
| Saaras v4, Batch | Longer audio, up to 10 minutes |

- `mode: codemix` writes each language in its own script and keeps English words in Latin letters. That is how people mix them, and names such as "PR" stay readable.
- The language is detected, so users never choose one.
- `keyterms` holds the words Ver hears most, such as GitHub and PR.

## Rules

- **V1.** Voice messages and audio files work the same as typed messages, with the same tools and daily limit.
- **V2.** Ver first shows what it heard, in small text, so a mistake is easy to spot.
- **V3.** Text sent along with the audio is part of the same message.
- **V4.** The model is told that the message was spoken, so it allows for misheard words and handles every task in it.
- **V5.** Audio is never saved by Ver. What was said is kept like any other message, for 30 days.
- **V6.** Up to 10 minutes and 25 MB.
- **V7.** The daily limit is checked before the audio is sent to Sarvam, because listening costs credits.

## When things go wrong

| Problem | What the user sees |
|---|---|
| No words in the audio | "I couldn't hear any words in that. Could you try again?" |
| Too long | "That's too long for me. Could you keep it under 10 minutes?" |
| Saaras or Discord's file server fails | "I couldn't listen to that. Try again in a minute, or type it out?" |

## Done when

- [ ] A voice message in Hinglish sets the right reminder.
- [ ] A 90-second message is answered in full.
- [ ] Silence gets a clear reply, and nothing is set.
- [ ] A user over the daily limit costs no speech credits.
