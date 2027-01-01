create table baby_record.book_media (
  guide_id text primary key references baby_record.book_guides(guide_id),
  figure_id text unique references baby_record.book_figures(figure_id),
  image_webp bytea check (octet_length(image_webp) between 100 and 700000),
  lesson_nos text[] not null default '{}',
  check ((figure_id is null) = (image_webp is null))
);
create table baby_record.care_tips (
  topic text primary key check (topic ~ '^[a-z]{2,16}$'),
  min_month smallint not null check (min_month >= 0),
  max_month smallint not null check (max_month between min_month and 36),
  title text not null,
  steps text[] not null,
  caution text not null,
  note_id text not null check (note_id ~ '^[a-f0-9]{24}$'),
  source_title text not null,
  reference_url text not null,
  image_webp bytea check (octet_length(image_webp) between 100 and 700000)
);
alter table baby_record.book_media enable row level security;
alter table baby_record.care_tips enable row level security;
revoke all on baby_record.book_media,baby_record.care_tips from public,anon,authenticated,service_role,baby_record_api;
grant select on baby_record.book_media,baby_record.care_tips to baby_record_api;
create policy approved_media on baby_record.book_media for select to baby_record_api
 using (exists(select from baby_record.book_guides g where g.guide_id=book_media.guide_id and g.figure_id is not distinct from book_media.figure_id)
   or (figure_id is null and exists(select from baby_record.book_readers)));
create policy approved_tips on baby_record.care_tips for select to baby_record_api
 using (exists(select from baby_record.book_readers));
