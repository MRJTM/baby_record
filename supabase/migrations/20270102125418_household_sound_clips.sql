-- Private loops are available only to the existing household library readers.
create table baby_record.sound_clips (
  id text primary key check (id ~ '^[a-z]{2,16}$'),
  source_note text not null unique check (source_note ~ '^[a-f0-9]{24}$'),
  audio_mp3 bytea not null check (octet_length(audio_mp3) between 10000 and 500000)
);
alter table baby_record.sound_clips enable row level security;
revoke all on baby_record.sound_clips from public,anon,authenticated,service_role,baby_record_api;
grant select (id,audio_mp3) on baby_record.sound_clips to baby_record_api;
create policy household_sounds on baby_record.sound_clips for select to baby_record_api
  using (exists(select 1 from baby_record.book_readers where account_id=(select baby_record.owner_id())));
