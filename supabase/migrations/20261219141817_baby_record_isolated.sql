-- Private server-only objects. Provision the role login secret out of band.
create role baby_record_api nologin noinherit;
create schema baby_record;
revoke all on schema baby_record from public, anon, authenticated, service_role;
grant usage on schema baby_record to baby_record_api;

create table baby_record.accounts (
  id uuid primary key default gen_random_uuid(),
  username text not null unique check (length(username) between 3 and 40),
  password_hash text not null,
  created_at timestamptz not null default now()
);
create table baby_record.sessions (
  token_hash text primary key check (length(token_hash)=64),
  account_id uuid not null references baby_record.accounts on delete cascade,
  expires_at timestamptz not null default now() + interval '30 days'
);
create index baby_sessions_owner on baby_record.sessions(account_id);
create index baby_sessions_expiry on baby_record.sessions(expires_at);

create function baby_record.owner_id() returns uuid
language sql stable security invoker set search_path = ''
as $$
  select account_id from baby_record.sessions
  where token_hash = current_setting('baby_record.token_hash', true) and expires_at > now()
$$;
revoke execute on function baby_record.owner_id() from public, anon, authenticated;
grant execute on function baby_record.owner_id() to baby_record_api;

create table baby_record.babies (
  account_id uuid not null default baby_record.owner_id() references baby_record.accounts on delete cascade,
  id uuid not null default gen_random_uuid(),
  profile jsonb not null check (jsonb_typeof(profile)='object' and profile ? 'name' and profile ? 'birthDate'),
  created_at timestamptz not null default now(),
  primary key (account_id, id)
);
create table baby_record.records (
  account_id uuid not null default baby_record.owner_id(),
  baby_id uuid not null,
  id text not null,
  data jsonb not null check (data ?& array['id','type','startAt'] and id = data->>'id'),
  primary key (account_id, baby_id, id),
  foreign key (account_id, baby_id) references baby_record.babies(account_id,id) on delete cascade
);
create index baby_records_time on baby_record.records(account_id,baby_id,(data->>'startAt'));
-- Store each question and answer together. A deleted record leaves the conversation intact.
create table baby_record.chat_turns (
  account_id uuid not null default baby_record.owner_id(),
  baby_id uuid not null,
  thread_id uuid not null,
  id uuid not null,
  question text not null check (length(question) between 1 and 2000),
  answer text not null check (length(answer) between 1 and 6000),
  record_id text,
  created_at timestamptz not null default clock_timestamp(),
  primary key (account_id,baby_id,id),
  foreign key (account_id,baby_id) references baby_record.babies(account_id,id) on delete cascade,
  foreign key (account_id,baby_id,record_id) references baby_record.records(account_id,baby_id,id) on delete set null (record_id)
);
create index baby_turns_thread on baby_record.chat_turns(account_id,baby_id,thread_id,created_at);
create index baby_turns_record on baby_record.chat_turns(account_id,baby_id,record_id) where record_id is not null;
create table baby_record.imports (
  claim_hash text primary key check (length(claim_hash)=64),
  profile jsonb not null,
  records jsonb not null check (jsonb_typeof(records)='array'),
  created_at timestamptz not null default now()
);

revoke all on all tables in schema baby_record from public, anon, authenticated, service_role;
grant select, insert on baby_record.accounts to baby_record_api;
grant select, insert, delete on baby_record.sessions to baby_record_api;
grant select, insert, update(profile) on baby_record.babies to baby_record_api;
grant select, insert, update(data), delete on baby_record.records to baby_record_api;
grant select, insert on baby_record.chat_turns to baby_record_api;
grant select, delete on baby_record.imports to baby_record_api;
alter table baby_record.accounts enable row level security;
alter table baby_record.sessions enable row level security;
alter table baby_record.babies enable row level security;
alter table baby_record.records enable row level security;
alter table baby_record.chat_turns enable row level security;
alter table baby_record.imports enable row level security;
create policy session_token on baby_record.sessions to baby_record_api
  using (token_hash = (select current_setting('baby_record.token_hash', true)))
  with check (token_hash = (select current_setting('baby_record.token_hash', true)));
create policy account_login on baby_record.accounts to baby_record_api
  using (id = (select baby_record.owner_id()) or username = (select current_setting('baby_record.username', true)))
  with check (username = (select current_setting('baby_record.username', true)));
create policy own_babies on baby_record.babies to baby_record_api
  using (account_id = (select baby_record.owner_id())) with check (account_id = (select baby_record.owner_id()));
create policy own_records on baby_record.records to baby_record_api
  using (account_id = (select baby_record.owner_id())) with check (account_id = (select baby_record.owner_id()));
create policy own_turns on baby_record.chat_turns to baby_record_api
  using (account_id = (select baby_record.owner_id())) with check (account_id = (select baby_record.owner_id()));
create policy import_with_code on baby_record.imports to baby_record_api
  using ((select baby_record.owner_id()) is not null and claim_hash = (select current_setting('baby_record.claim_hash', true)));
