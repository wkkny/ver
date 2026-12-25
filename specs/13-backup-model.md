# 13: Backup model

Status: built. Depends on [01](01-foundation.md).

A reminder agent that says "I can't think right now" just gave someone a reason to put things off. When Sarvam 105B fails, Ver answers with an open-weight model from Sarvam's Token Factory instead.

## How it works

1. Every request goes to Sarvam 105B first.
2. If it takes over 25 seconds, fails or returns nothing, the same request goes to Gemma 4 31B. It gets the same messages and tools, so it can finish what Sarvam 105B started.
3. After an outage, Sarvam 105B rests for a minute, so the next messages don't wait for it.

## Rules

- **B1.** A user never has to repeat a message because one model is down. The rest of the reply is handled as usual: language, buttons and voice.
- **B2.** A reminder is never set twice. Tools that already ran are part of the request, and the backup continues from there.
- **B3.** A wrong API key or an empty balance doesn't use the backup, since every model would refuse.
- **B4.** An empty or refused reply is about one message, so Sarvam 105B is still tried first for the next one.
- **B5.** Only the kind of error is logged, never the message.

## Why Gemma 4

We ran the same 8 messages through four Token Factory models: reminders, changes, Hinglish, Tamil, Kannada, GitHub and a document. Gemma 4 handled all the tools and languages we tried and was the fastest, at about 1 to 2 seconds a reply. DeepSeek V4.1 Flash also did well. GLM 5.3 Flash hit a rate limit, and Qwen 3.8 was slower.

## Done when

- [ ] With Sarvam 105B down, a reminder can be set, changed and listed in English, Hinglish and Tamil.
- [ ] If Sarvam 105B fails after setting a reminder, the reply still arrives and there is only one reminder.
