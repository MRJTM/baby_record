-- Private source archive, with a separate reviewed retrieval layer.
create table baby_record.book_readers (
  account_id uuid primary key references baby_record.accounts(id) on delete cascade
);
create table baby_record.book_pages (
  page_no smallint primary key,
  title text not null,
  photo text not null,
  side text not null check (side in ('L','R')),
  photo_sha256 text not null check(length(photo_sha256)=64),
  ocr_text text not null,
  layout jsonb not null check(jsonb_typeof(layout)='array'),
  unique(photo,side)
);
create table baby_record.book_figures (
  figure_id text primary key,
  page_no smallint not null references baby_record.book_pages,
  bounds jsonb not null check(jsonb_array_length(bounds)=4),
  image_webp bytea not null check(octet_length(image_webp) between 100 and 700000),
  unique(figure_id,page_no)
);
create table baby_record.book_guides (
  guide_id text primary key,
  page_no smallint not null references baby_record.book_pages,
  min_month smallint not null check(min_month>=0),
  max_month smallint not null check(max_month between min_month and 36),
  skill text not null,
  activity text not null,
  method text not null,
  observation text not null,
  figure_id text,
  foreign key (figure_id,page_no) references baby_record.book_figures(figure_id,page_no)
);
alter table baby_record.book_readers enable row level security;
alter table baby_record.book_pages enable row level security;
alter table baby_record.book_guides enable row level security;
alter table baby_record.book_figures enable row level security;
revoke all on baby_record.book_readers,baby_record.book_pages,baby_record.book_guides,baby_record.book_figures
 from public,anon,authenticated,service_role,baby_record_api;
-- The app can read only the guide and linked illustrations. OCR stays archival.
grant select on baby_record.book_readers,baby_record.book_guides,baby_record.book_figures to baby_record_api;
create policy own_reader on baby_record.book_readers for select to baby_record_api
 using (account_id=(select baby_record.owner_id()));
create policy family_guides on baby_record.book_guides for select to baby_record_api
 using (exists(select from baby_record.book_readers));
create policy linked_figures on baby_record.book_figures for select to baby_record_api
 using (exists(select from baby_record.book_guides g where g.figure_id=book_figures.figure_id));
