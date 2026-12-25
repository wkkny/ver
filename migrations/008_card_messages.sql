-- Which Discord message shows the card, so Ver can edit it later. Closed cards have nothing left to tap.
alter table cards add column message_id text, add column closed boolean not null default false;
create index on cards (user_id, id) where message_id is not null and not closed;
