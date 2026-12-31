-- Non-secret resource identifiers, isolated from content, never sent to the client.
create table baby_record.lesson_storage (
  collection text primary key,
  cloud_account text not null check (cloud_account ~ '^[0-9]{10,20}$')
);
alter table baby_record.lesson_storage enable row level security;
revoke all on baby_record.lesson_storage from public, anon, authenticated, service_role, baby_record_api;
grant select on baby_record.lesson_storage to baby_record_api;
create policy playback_for_members on baby_record.lesson_storage for select to baby_record_api
  using ((select baby_record.owner_id()) is not null);
