# 09: Voice replies

Status: built. Depends on [08](08-voice-messages.md).

If you talked to Ver because your hands were busy, reading the answer doesn't help.

## Behaviour

> **You:** 🎤 "kal subah nau baje bill bharne ka reminder laga do"
> **Ver:** कल सुबह 9:00 बजे का reminder सेट कर दिया है।
> 🔊 0:03, the same words as a Discord voice message

> **You:** read it to me
> **Ver:** The last answer again, as text and as a voice message

> **You:** stop sending me audio · always reply with voice

## Sarvam

**Bulbul v4 Flash** speaks English and 10 Indian languages: Hindi, Bengali, Gujarati, Kannada, Malayalam, Marathi, Odia, Punjabi, Tamil and Telugu.

- Each language has its own voice, chosen by the script of the reply.
- Audio is asked for as 48 kHz Opus, which Discord plays as a real voice message with a waveform. Ver reads the length and waveform from the file itself, so no audio tools need to be installed.

## Rules

- **S1.** Ver replies with audio when the user spoke, or asked to hear something.
- **S2.** The user can change this in words: after voice messages (the default), always, or only when asked.
- **S3.** The text is always sent too, and first, so nobody waits for the audio.
- **S4.** Links, code, symbols and emojis are not read out.
- **S5.** Very long replies are read up to about 2,400 characters, ending at a full sentence.
- **S6.** Audio is never saved by Ver.

## When things go wrong

| Problem | What the user sees |
|---|---|
| Bulbul fails after a voice message | Only the text |
| Bulbul fails when the user asked to hear it | "I couldn't turn that into audio this time, so here it is only as text." |

## Done when

- [ ] A voice message gets a text reply and a voice message that plays in Discord on a phone.
- [ ] "Read it to me" and "bol ke sunao" both work.
- [ ] After "stop sending me audio", voice messages get only text.
- [ ] A reply in each of the 11 languages is understandable.
