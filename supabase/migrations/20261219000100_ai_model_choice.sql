-- CS-095. Owner-chosen Claude model, stored next to the AI budget singleton.
-- Additive and idempotent. Deliberately unapplied by the build workflow: until it is
-- applied the app ignores the setting and uses AI_MODEL or the code default.
alter table public.content_studio_ai_budget add column if not exists model text check (model is null or length(model) between 1 and 100);
alter table public.content_studio_ai_budget add column if not exists model_version integer not null default 1 check (model_version > 0);
create table if not exists public.content_studio_ai_model_operations (
  operation_id uuid primary key,
  timestamp timestamptz not null default clock_timestamp(),
  payload jsonb not null,
  previous_model text,
  resulting_version integer not null
);
alter table public.content_studio_ai_budget enable row level security;
alter table public.content_studio_ai_model_operations enable row level security;
revoke all on public.content_studio_ai_model_operations from public, anon, authenticated;
grant select, insert, update on public.content_studio_ai_model_operations to service_role;

create or replace function public.content_studio_ai_model(p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  budget public.content_studio_ai_budget;
  previous jsonb;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception using errcode = '22023', message = 'invalid data'; end if;
  if p_action = 'get' then
    -- A plain read: it runs before every AI call and must not queue behind admission.
    select * into strict budget from public.content_studio_ai_budget where singleton;
    return jsonb_build_object('model', budget.model, 'version', budget.model_version);
  elsif p_action = 'set' then
    -- Same singleton lock as admission and cap edits, so a change never interleaves with them.
    select * into strict budget from public.content_studio_ai_budget where singleton for update;
    if not p_data ?& array['operationId','expectedVersion','model','actorHash'] then
      raise exception using errcode = '22023', message = 'invalid model change';
    end if;
    if coalesce(p_data->>'expectedVersion','') !~ '^[1-9][0-9]*$' or coalesce(p_data->>'actorHash','') !~ '^[a-f0-9]{64}$'
      or coalesce(p_data->>'operationId','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception using errcode = '22023', message = 'invalid model values';
    end if;
    -- The allowed list. Replace this function to add a model; the app checks the same list first.
    if p_data->>'model' is null or p_data->>'model' not in ('claude-haiku-5-5','claude-sonnet-5-5','claude-opus-5-5','claude-fable-5-2') then
      raise exception using errcode = '22023', message = 'model not allowed';
    end if;
    select payload into previous from public.content_studio_ai_model_operations where operation_id = (p_data->>'operationId')::uuid;
    if found then
      if previous <> p_data then raise exception using errcode = 'AC001', message = 'operation conflict'; end if;
      return jsonb_build_object('ok', true);
    end if;
    if (p_data->>'expectedVersion')::integer <> budget.model_version then raise exception using errcode = 'AS001', message = 'stale model'; end if;
    update public.content_studio_ai_budget set model = p_data->>'model', model_version = model_version + 1 where singleton;
    insert into public.content_studio_ai_model_operations(operation_id, payload, previous_model, resulting_version)
      values ((p_data->>'operationId')::uuid, p_data, budget.model, budget.model_version + 1);
    return jsonb_build_object('ok', true);
  end if;
  raise exception using errcode = '22023', message = 'unknown action';
end $$;
revoke all on function public.content_studio_ai_model(text,jsonb) from public, anon, authenticated;
grant execute on function public.content_studio_ai_model(text,jsonb) to service_role;
