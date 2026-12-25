-- A tag such as 'ta-IN' for Tamil script or 'ta-Latn' for Tamil in Latin letters. Null until the user has written enough to tell.
alter table users add column language text;
-- The user chose the language, so messages in another one don't change it.
alter table users add column language_fixed boolean not null default false;
grant update (language, language_fixed) on users to ver_app;
