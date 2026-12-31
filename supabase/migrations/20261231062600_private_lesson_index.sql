-- Shared learning material only. No profiles, transcripts, session data or URLs.
create table baby_record.lesson_index (
  collection text not null,
  lesson_no text not null check (lesson_no ~ '^[0-9]{3}$'),
  min_month smallint not null check (min_month >= 0),
  max_month smallint not null check (max_month >= min_month),
  title text not null,
  skill text not null,
  cues jsonb not null check (jsonb_typeof(cues) = 'array'),
  guide jsonb,
  primary key (collection,lesson_no)
);
alter table baby_record.lesson_index enable row level security;
revoke all on baby_record.lesson_index from public, anon, authenticated, service_role, baby_record_api;
grant select on baby_record.lesson_index to baby_record_api;
create policy lessons_for_members on baby_record.lesson_index for select to baby_record_api
  using ((select baby_record.owner_id()) is not null);
