-- Replies are text only, unless the user asks for audio. "when_spoken" was the old default, so everyone on it moves to the new one.
alter table users alter column voice_replies set default 'never';
update users set voice_replies = 'never' where voice_replies = 'when_spoken';
