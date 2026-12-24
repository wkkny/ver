-- Queries for a user run as ver_app, which can only see rows matching the ver.user_id setting.
do $$ begin
  if not exists (select from pg_roles where rolname = 'ver_app') then create role ver_app nologin; end if;
end $$;
grant ver_app to current_user with set true;
grant usage on schema public to ver_app;

create table users (
  id text primary key check (id ~ '^\d{17,20}$'), -- Discord user ID
  created_at timestamptz not null default now()
);
alter table users enable row level security;
create policy own_rows on users to ver_app using (id = current_setting('ver.user_id', true));
grant select, insert on users to ver_app;

create table messages (
  id bigint generated always as identity primary key,
  user_id text not null references users on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index on messages (user_id, id);
create index on messages (created_at);
alter table messages enable row level security;
create policy own_rows on messages to ver_app using (user_id = current_setting('ver.user_id', true));
grant select, insert on messages to ver_app;

create table usage (
  user_id text not null references users on delete cascade,
  day date not null, -- in India
  requests integer not null,
  primary key (user_id, day)
);
alter table usage enable row level security;
create policy own_rows on usage to ver_app using (user_id = current_setting('ver.user_id', true));
grant select, insert, update on usage to ver_app;
