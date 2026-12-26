-- The upload shares the ID of its generic chat receipt. Neither chat nor
-- the public asset cache contains the image or its transcription.
create table baby_record.library_images (
  account_id uuid not null default baby_record.owner_id(),
  baby_id uuid not null,
  id uuid not null,
  title text not null check (length(title) between 1 and 60),
  notes text not null default '' check (length(notes)<=1000),
  transcription text not null default '' check (length(transcription)<=8000),
  enabled boolean not null default false,
  photo bytea not null check (octet_length(photo) between 32 and 1800000),
  preview bytea not null check (octet_length(preview) between 32 and 30000),
  created_at timestamptz not null default now(),
  revision integer not null default 1,
  primary key (account_id,baby_id,id),
  foreign key (account_id,baby_id,id) references baby_record.chat_turns(account_id,baby_id,id) on delete cascade
);
create table baby_record.library_sources (
  account_id uuid not null default baby_record.owner_id(),
  baby_id uuid not null,
  turn_id uuid not null,
  image_id uuid not null,
  primary key (account_id,baby_id,turn_id,image_id),
  foreign key (account_id,baby_id,turn_id) references baby_record.chat_turns(account_id,baby_id,id) on delete cascade,
  foreign key (account_id,baby_id,image_id) references baby_record.library_images(account_id,baby_id,id) on delete cascade
);
create index library_sources_image on baby_record.library_sources(account_id,baby_id,image_id);
revoke all on baby_record.library_images,baby_record.library_sources from public,anon,authenticated;
grant select,insert,delete,update(title,notes,transcription,enabled,revision) on baby_record.library_images to baby_record_api;
grant select,insert on baby_record.library_sources to baby_record_api;
alter table baby_record.library_images enable row level security;
alter table baby_record.library_images force row level security;
alter table baby_record.library_sources enable row level security;
alter table baby_record.library_sources force row level security;
create policy own_images on baby_record.library_images to baby_record_api
  using (account_id = (select baby_record.owner_id())) with check (account_id = (select baby_record.owner_id()));
create policy own_sources on baby_record.library_sources to baby_record_api
  using (account_id = (select baby_record.owner_id())) with check (account_id = (select baby_record.owner_id()));
