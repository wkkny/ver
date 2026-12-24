create table reminders (
  id bigint generated always as identity primary key,
  user_id text not null references users on delete cascade,
  text text not null,
  first_at timestamptz not null, -- repeats are counted from here
  repeat text not null default 'none' check (repeat in ('none', 'daily', 'weekdays', 'weekly', 'monthly')),
  follow_up_minutes integer not null check (follow_up_minutes between 5 and 10080),
  follow_ups integer not null check (follow_ups between 0 and 10),
  due_at timestamptz not null, -- which repeat this is
  next_at timestamptz, -- when to send the next message, or null after the last one
  sent integer not null default 0, -- messages sent for this repeat
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index on reminders (user_id);
create index on reminders (next_at) where done_at is null;
alter table reminders enable row level security;
create policy own_rows on reminders to ver_app using (user_id = current_setting('ver.user_id', true));
grant select, insert, update, delete on reminders to ver_app;

-- The tools behind each reply. Without them in the history, the model learns to say "done" without calling any.
alter table messages add column steps jsonb;
grant update (steps) on messages to ver_app;
