-- CS-102 (#263). Create future schedule slots from the daily pattern.
-- Additive and idempotent: one new function, no table change. Deliberately
-- unapplied by the build workflow. Until it is applied "Add slots" reports the
-- ordinary provider error and nothing else in the app changes.
--
-- One call is one transaction under the same authority lock as every other
-- content write. The operation ID is the idempotency key: a repeat with the
-- same request returns the first result and creates nothing. A slot that already
-- exists (same Content ID) is skipped, never overwritten, so two overlapping
-- requests cannot create duplicates. One audit event records the count and range.
create or replace function public.content_studio_create_slots(
  p_operation_id text, p_patch_hash text, p_actor_hash text, p_from text, p_to text, p_rows jsonb
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare
  old_operation public.content_studio_operations%rowtype;
  target text;
  created_ids text[];
  created integer;
  outcome text;
  response jsonb;
begin
  perform content_studio_private.content_studio_cutover_assert_write();
  if p_operation_id is null or length(p_operation_id) not between 1 and 200
     or p_patch_hash is null or p_patch_hash !~ '^[0-9a-f]{64}$'
     or p_actor_hash is null or p_actor_hash !~ '^[0-9a-f]{64}$'
     or p_from is null or p_from !~ '^\d{4}-\d{2}-\d{2}$' or p_to is null or p_to !~ '^\d{4}-\d{2}-\d{2}$'
     or p_from > p_to
     or p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 700 then
    raise exception 'invalid slot request' using errcode = '22023';
  end if;
  target := 'slots:' || p_from || '..' || p_to;

  perform pg_advisory_xact_lock(hashtextextended('content_studio_authority', 0));
  select * into old_operation from public.content_studio_operations where operation_id = p_operation_id;
  if found then
    if old_operation.patch_hash <> p_patch_hash or old_operation.target_kind <> 'schedule'
       or old_operation.target_id <> target or old_operation.actor_hash <> p_actor_hash then
      return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'steps',
        jsonb_build_array(jsonb_build_object('state','conflict','reason','operation_reused_with_different_patch')), 'revision', null);
    end if;
    return old_operation.result || jsonb_build_object('replayed', true);
  end if;

  -- Only the fixed slot shape may be created: standard ID, matching platform and
  -- slot, a Taipei time, no past day, and no field beyond the six listed.
  if exists (
    select 1 from jsonb_array_elements(p_rows) e
    where jsonb_typeof(e) <> 'object'
      or exists (select 1 from jsonb_object_keys(e) k
                 where k <> all(array['content_id','parent_content_id','posted','date','platform','slot','publish_time']))
      or e->>'content_id' !~ '^\d{4}-\d{2}-\d{2}-(MAIN|2ND)-(X|TH|LI)$'
      or substr(e->>'content_id', 1, 10) < p_from or substr(e->>'content_id', 1, 10) > p_to
      or substr(e->>'content_id', 1, 10) < to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD')
      or (e->>'platform') is distinct from (case right(e->>'content_id', 2) when '-X' then 'X' when 'TH' then 'Threads' when 'LI' then 'LinkedIn' end)
      or (e->>'slot') is distinct from (case substr(e->>'content_id', 12, 4) when 'MAIN' then 'Main' when '2ND-' then '2nd' end)
      or coalesce(e->>'publish_time', '') !~ '^([01]\d|2[0-3]):[0-5]\d$'
      or coalesce((e->>'posted')::boolean, false) is distinct from false
      or (e->>'parent_content_id') is distinct from (case right(e->>'content_id', 2) when 'TH' then replace(e->>'content_id', '-TH', '-X') else null end)
  ) then
    raise exception 'invalid slot row' using errcode = '22023';
  end if;
  -- A Threads slot needs its X slot, already stored or in this same request.
  if exists (
    select 1 from jsonb_array_elements(p_rows) e
    where (e->>'parent_content_id') is not null
      and not exists (select 1 from public.content_studio_schedule s where s.content_id = e->>'parent_content_id')
      and not exists (select 1 from jsonb_array_elements(p_rows) o where o->>'content_id' = e->>'parent_content_id')
  ) then
    raise exception 'slot parent missing' using errcode = '22023';
  end if;

  with ins as (
    insert into public.content_studio_schedule as t
      (content_id, parent_content_id, posted, date, platform, slot, publish_time, created_by_op, updated_by_op)
    select r.content_id, r.parent_content_id, false, coalesce(r.date, ''), r.platform, r.slot, r.publish_time, p_operation_id, p_operation_id
    from jsonb_to_recordset(p_rows) as r(content_id text, parent_content_id text, date text, platform text, slot text, publish_time text)
    on conflict (content_id) do nothing
    returning t.content_id
  )
  select coalesce(array_agg(content_id order by content_id), array[]::text[]) into created_ids from ins;
  created := coalesce(array_length(created_ids, 1), 0);
  outcome := case when created > 0 then 'applied' else 'already_applied' end;

  insert into public.content_studio_row_history (operation_id, target_kind, target_id, before_image, row_version_before, changed_fields)
    select p_operation_id, 'schedule', id, null, null, array['content_id'] from unnest(created_ids) id;
  insert into public.content_studio_audit_events (operation_id, actor_hash, target_kind, target_id, changed_fields, before_hash, after_hash, outcome)
    values (p_operation_id, p_actor_hash, 'schedule', target, array['created:' || created], null,
            encode(sha256(convert_to(array_to_string(created_ids, ','), 'UTF8')), 'hex'), outcome);

  response := jsonb_build_object('ok', true, 'code', null, 'steps', jsonb_build_array(jsonb_build_object('state', outcome)),
    'revision', null, 'created', created, 'from', p_from, 'to', p_to);
  insert into public.content_studio_operations (operation_id, patch_hash, target_kind, target_id, actor_hash, result)
    values (p_operation_id, p_patch_hash, 'schedule', target, p_actor_hash, response);
  return response;
end $$;
revoke all on function public.content_studio_create_slots(text, text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.content_studio_create_slots(text, text, text, text, text, jsonb) to service_role;
