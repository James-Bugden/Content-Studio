-- CS-103 (#264). One guarded, atomic batch insert of new Library posts (Add posts).
-- Additive and idempotent (create or replace). RLS is already on for every table it touches; the
-- function is executable by the service role only. Deliberately unapplied by the build workflow:
-- until it is applied the confirm step fails closed and nothing else changes.
--
-- Contract (the application allocates the Library IDs; this function never invents them):
--  * p_operation_id is the idempotency key. A repeat with the same batch hash and actor returns the
--    stored result with replayed=true and writes nothing; a different hash or actor is a CONFLICT.
--  * Every row is created through content_studio_mutate (mode 'copy', expected version null), so it
--    gets the same row history and audit entry as any other insert. A Library ID that already exists
--    (a concurrent allocation) is a CONFLICT for the whole batch and nothing is written.
--  * One extra audit event records the count and the source name, never any post text.
begin;
create or replace function public.content_studio_insert_library_posts(
  p_operation_id text, p_batch_hash text, p_actor_hash text, p_source text, p_rows jsonb
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public, pg_temp as $$
declare
  old_operation public.content_studio_operations%rowtype;
  item jsonb;
  n integer := 0;
  new_id text;
  ids text[] := array[]::text[];
  row_result jsonb;
  response jsonb;
begin
  perform content_studio_private.content_studio_cutover_assert_write();
  if p_operation_id is null or length(p_operation_id) not between 8 and 80
     or p_batch_hash is null or p_batch_hash !~ '^[0-9a-f]{64}$'
     or p_actor_hash is null or p_actor_hash !~ '^[0-9a-f]{64}$'
     or p_source is null or length(p_source) not between 1 and 200
     or p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 40
     or octet_length(p_rows::text) > 524288 then
    raise exception 'invalid batch envelope' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('content_studio_authority', 0));
  select * into old_operation from public.content_studio_operations where operation_id = p_operation_id;
  if found then
    if old_operation.mode <> 'copy' or old_operation.target_kind <> 'library_batch'
       or old_operation.patch_hash <> p_batch_hash or old_operation.actor_hash <> p_actor_hash then
      return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'steps',
        jsonb_build_array(jsonb_build_object('state','conflict','reason','operation_reused_with_different_batch')), 'revision', null);
    end if;
    return old_operation.result || jsonb_build_object('replayed', true);
  end if;
  begin
    for item in select value from jsonb_array_elements(p_rows) loop
      n := n + 1;
      if jsonb_typeof(item) <> 'object' or coalesce(item #>> '{id}', '') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
         or jsonb_typeof(item -> 'data') <> 'object' then
        raise exception 'invalid batch row' using errcode = '22023';
      end if;
      new_id := item ->> 'id';
      ids := ids || new_id;
      row_result := content_studio_private.content_studio_mutate('copy', p_operation_id || ':' || n,
        encode(sha256(convert_to(p_batch_hash || ':' || n, 'UTF8')), 'hex'), p_actor_hash, 'library', new_id, null, item -> 'data');
      if row_result ->> 'ok' <> 'true' or row_result #>> '{steps,0,state}' <> 'applied' then
        raise exception 'library id already used' using errcode = 'P0001';
      end if;
    end loop;
  exception when raise_exception then
    -- Everything the loop wrote is rolled back with this block.
    return jsonb_build_object('ok', false, 'code', 'CONFLICT', 'steps',
      jsonb_build_array(jsonb_build_object('state','conflict','reason','library_id_already_used')), 'revision', null);
  end;
  response := jsonb_build_object('ok', true, 'code', null, 'steps', jsonb_build_array(jsonb_build_object('state','applied')),
    'revision', n, 'ids', to_jsonb(ids));
  insert into public.content_studio_audit_events (operation_id, actor_hash, target_kind, target_id, changed_fields, before_hash, after_hash, outcome)
    values (p_operation_id, p_actor_hash, 'library_batch', 'add_posts:' || n || ':' || p_source, array['add_posts'], null,
      encode(sha256(convert_to(p_batch_hash, 'UTF8')), 'hex'), 'applied');
  insert into public.content_studio_operations (operation_id, patch_hash, target_kind, target_id, actor_hash, result, mode)
    values (p_operation_id, p_batch_hash, 'library_batch', ids[1], p_actor_hash, response, 'copy');
  return response;
end $$;
revoke all on function public.content_studio_insert_library_posts(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.content_studio_insert_library_posts(text, text, text, text, jsonb) to service_role;
commit;
