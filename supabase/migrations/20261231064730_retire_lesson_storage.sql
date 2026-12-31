-- Remove only the temporary OIDC mapping created during this rollout.
-- Direct, scoped signing does not use the cloud account ID.
do $$
begin
  if exists (select from baby_record.lesson_storage where collection <> 'youzao-0-3m-v1') then
    raise exception 'Unrelated mapping found';
  end if;
  drop table baby_record.lesson_storage restrict;
end $$;
