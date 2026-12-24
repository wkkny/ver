alter table users add column dm_failures integer not null default 0;
grant update (dm_failures) on users to ver_app;

create table connections (
  user_id text not null references users on delete cascade,
  service text not null check (service in ('github')),
  account_id text not null,
  login text not null,
  secret text not null, -- encrypted tokens
  broken boolean not null default false,
  primary key (user_id, service)
);

create table watches (
  id bigint generated always as identity primary key,
  user_id text not null references users on delete cascade,
  kind text not null check (kind in ('my_prs', 'repo', 'item', 'label')),
  repo text, -- null means every repo the user connected
  number integer,
  label text,
  paused boolean not null default false,
  created_at timestamptz not null default now(),
  checked_at timestamptz not null default now(),
  unique nulls not distinct (user_id, kind, repo, number, label),
  check (kind = 'my_prs' or repo is not null),
  check ((kind = 'item') = (number is not null)),
  check ((kind = 'label') = (label is not null))
);

-- What each user was last told about a PR or issue.
create table item_states (
  user_id text not null references users on delete cascade,
  repo text not null,
  number integer not null,
  state jsonb not null,
  primary key (user_id, repo, number)
);

create table mutes (
  user_id text not null references users on delete cascade,
  repo text not null default '', -- '' means everything
  number integer not null default 0, -- 0 means the whole repo
  until timestamptz not null,
  primary key (user_id, repo, number)
);

-- Messages with buttons. They are saved before they are sent, so a restart neither loses nor repeats one.
create table cards (
  id bigint generated always as identity primary key,
  user_id text not null references users on delete cascade,
  keys text[] not null default '{}', -- the GitHub events it reports
  card jsonb not null,
  tapped integer[] not null default '{}',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index on cards (user_id, id);
create index on cards (user_id) where sent_at is null;

do $$ declare name text; begin
  foreach name in array array['connections', 'watches', 'item_states', 'mutes', 'cards'] loop
    execute format('alter table %I enable row level security', name);
    execute format('create policy own_rows on %I to ver_app using (user_id = current_setting(''ver.user_id'', true))', name);
    execute format('grant select, insert, update, delete on %I to ver_app', name);
  end loop;
end $$;
