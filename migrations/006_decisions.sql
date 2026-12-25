-- A GitHub alert that can wait. It is sent later as part of a summary.
alter table cards add column held boolean not null default false;
alter table users add column alert_style text not null default 'important_first' check (alert_style in ('important_first', 'everything'));
grant update (alert_style) on users to ver_app;

-- When the latest message about this reminder was sent.
alter table reminders add column sent_at timestamptz;
