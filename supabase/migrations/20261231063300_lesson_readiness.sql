-- Only list lessons whose video and step previews have passed remote verification.
alter table baby_record.lesson_index add column ready boolean not null default false;
