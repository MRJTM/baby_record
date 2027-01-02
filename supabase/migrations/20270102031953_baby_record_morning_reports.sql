-- Only a numerical digest is scheduled. At read time the app interprets
-- the latest entries, so a correction never requires deleting a report.
create extension if not exists pg_cron;

create table baby_record.daily_reports (
  account_id uuid not null,
  baby_id uuid not null,
  report_day date not null,
  published_at timestamptz not null default now(),
  metrics jsonb not null,
  primary key (account_id,baby_id,report_day),
  foreign key (account_id,baby_id) references baby_record.babies(account_id,id) on delete cascade
);
alter table baby_record.daily_reports enable row level security;
revoke all on baby_record.daily_reports from public,anon,authenticated,service_role,baby_record_api;
grant select on baby_record.daily_reports to baby_record_api;
create policy read_own_report on baby_record.daily_reports for select to baby_record_api
  using(account_id=(select baby_record.owner_id()));

-- Scheduled as the migration owner, never callable by an app session.
create function baby_record.publish_daily_reports() returns bigint
language sql security invoker set search_path='' as $$
  with period as (
    select ((now() at time zone 'Asia/Shanghai' - interval '8 hours')::date - 1) d
  ), input as (
    select b.account_id,b.id,d, r.data->>'type' kind, r.data->>'feedingMethod' method,
      case when r.data->>'amountMl' ~ '^[0-9]+(\.[0-9]+)?$' then (r.data->>'amountMl')::numeric end ml,
      (r.data->>'startAt')::timestamp a, (r.data->>'endAt')::timestamp z
    from baby_record.babies b cross join period
    left join baby_record.records r on r.baby_id=b.id and r.account_id=b.account_id
      and r.data->>'startAt' < (d+1)::text
      and (r.data->>'startAt'>=d::text or (r.data->>'type'='sleep' and r.data->>'endAt'>d::text||'T00:00:00'))
    where b.profile->>'birthDate'<=d::text
  ), agg as (
    select account_id,id,d, count(*) filter(where kind='feeding') feeds,
      count(*) filter(where kind='feeding' and method='breast') breast,
      count(*) filter(where kind='feeding' and method='bottle' and ml>0) measured,
      coalesce(sum(ml) filter(where kind='feeding' and method='bottle' and ml>0),0) milk,
      count(*) filter(where kind='diaper') diapers,
      range_agg(tsrange(greatest(a,d::timestamp),least(z,(d+1)::timestamp),'[)'))
        filter(where kind='sleep' and z>a and z>d::timestamp) spans
    from input group by account_id,id,d
  ), published as (
    insert into baby_record.daily_reports(account_id,baby_id,report_day,metrics)
    select account_id,id,d,jsonb_build_object('feedCount',feeds,'breastCount',breast,
      'measured',measured,'milk',milk,'diaperCount',diapers,
      'segments',s.n,'sleepMinutes',s.minutes,'longest',s.longest)
    from agg cross join lateral (
      select count(*) n,coalesce(round(sum(extract(epoch from upper(t)-lower(t)))/60),0) minutes,
        coalesce(round(max(extract(epoch from upper(t)-lower(t)))/60),0) longest
      from unnest(spans) t
    ) s
    on conflict do nothing returning 1
  ) select count(*) from published;
$$;
revoke execute on function baby_record.publish_daily_reports() from public,anon,authenticated,service_role,baby_record_api;
do $$
begin
  if current_setting('cron.timezone') not in ('GMT','UTC','Etc/UTC') then
    raise exception 'Expected UTC scheduler';
  end if;
  perform cron.schedule('baby-record-morning-v1','0 0 * * *','select baby_record.publish_daily_reports()');
  perform baby_record.publish_daily_reports();
end;
$$;
