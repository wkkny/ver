alter table users add column voice_replies text not null default 'when_spoken' check (voice_replies in ('when_spoken', 'always', 'never'));
grant update (voice_replies) on users to ver_app;
