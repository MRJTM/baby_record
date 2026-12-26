-- Short-lived, authenticated envelopes. No Xiaomi service credentials or web cookies.
create table baby_record.speaker_relay (
  id uuid primary key,
  account_id uuid not null default baby_record.owner_id() references baby_record.accounts(id) on delete cascade,
  destination text not null check (length(destination)=64),
  request text not null check (length(request)<=12000),
  response text check (length(response)<=96000),
  claimed boolean not null default false,
  expires_at timestamptz not null default clock_timestamp()+interval '40 seconds'
);
create index speaker_relay_by_account on baby_record.speaker_relay(account_id);
create index speaker_relay_by_destination on baby_record.speaker_relay(destination,expires_at);
alter table baby_record.speaker_relay enable row level security;
revoke all on baby_record.speaker_relay from public,anon,authenticated,service_role;
grant select,delete,insert(id,destination,request),update(claimed,response) on baby_record.speaker_relay to baby_record_api;
create policy relay_submit on baby_record.speaker_relay for insert to baby_record_api
  with check (account_id=(select baby_record.owner_id()));
create policy relay_owner on baby_record.speaker_relay for select to baby_record_api
  using (account_id=(select baby_record.owner_id()));
create policy relay_remove on baby_record.speaker_relay for delete to baby_record_api
  using (account_id=(select baby_record.owner_id()));
create policy relay_worker on baby_record.speaker_relay for all to baby_record_api
  using (destination=(select encode(sha256(convert_to(nullif(current_setting('baby_record.relay', true),''),'UTF8')),'hex')))
  with check (destination=(select encode(sha256(convert_to(nullif(current_setting('baby_record.relay', true),''),'UTF8')),'hex')));
