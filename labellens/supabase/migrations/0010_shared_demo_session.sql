begin;
alter table public.supply_chain_ids add column if not exists demo_run_id uuid;
alter table public.supply_chain_ids add column if not exists unit_count integer
  check (unit_count between 50 and 100);
create index if not exists ll_chain_demo_run on public.supply_chain_ids(demo_run_id);

create table if not exists public.demo_session (
  singleton boolean primary key default true check(singleton),
  revision integer not null default 0,
  run_id uuid,
  generated_at timestamptz,
  products jsonb not null default '[]',
  complaints jsonb not null default '[]'
);
insert into public.demo_session(singleton) values(true) on conflict do nothing;
alter table public.demo_session enable row level security;
revoke all on public.demo_session from public,anon,authenticated;
grant select,update on public.demo_session to service_role;

-- Realtime publishes only a revision. Session data is served by the role-checked API.
create table if not exists public.demo_session_signal (
  singleton boolean primary key default true check(singleton),
  revision integer not null default 0
);
insert into public.demo_session_signal(singleton) values(true) on conflict do nothing;
alter table public.demo_session_signal enable row level security;
revoke all on public.demo_session_signal from public,anon,authenticated;
grant select on public.demo_session_signal to anon,authenticated;
drop policy if exists demo_revision_read on public.demo_session_signal;
create policy demo_revision_read on public.demo_session_signal for select to anon,authenticated using(true);
do $$ begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='demo_session_signal') then
    alter publication supabase_realtime add table public.demo_session_signal;
  end if;
end $$;

create or replace function public.ll_change_demo_session(
  p_revision integer, p_action text, p_run jsonb default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  current_session public.demo_session;
  next_run uuid;
begin
  select * into current_session from public.demo_session where singleton for update;
  if current_session.revision <> p_revision then
    raise exception using errcode='40001', message='Demo session changed';
  end if;
  if p_action not in ('start','regenerate','end')
     or (p_action='start') <> (current_session.run_id is null) then
    raise exception 'Action does not match current demo state';
  end if;

  -- Lock the old IDs before removing their dependent recall history and scans.
  perform id from public.supply_chain_ids where demo_run_id=current_session.run_id order by id for update;
  delete from public.supply_chain_actions where registry_id in (
    select id from public.supply_chain_ids where demo_run_id=current_session.run_id
  );
  delete from public.supply_chain_ids where demo_run_id=current_session.run_id;

  if p_action <> 'end' then
    next_run := (p_run->>'runId')::uuid;
    insert into public.supply_chain_ids(id, identifier, kind, product_name, origin_plant,
      distributor_name, authorized_state, authorized_city, origin_proof, is_demo, demo_run_id, unit_count)
    select b.id, b.identifier, 'BATCH', b.product_name, b.origin_plant, b.distributor_name,
      b.authorized_state, b.authorized_city, 'Simulated origin declaration', true, next_run, b.unit_count
    from jsonb_to_recordset(p_run->'batches') as b(id uuid, identifier text, product_name text,
      origin_plant text, distributor_name text, authorized_state text, authorized_city text, unit_count integer);
    insert into public.supply_chain_scans(registry_id, request_id, scan_state, scan_city, counterfeit, is_demo, simulated)
    select s.registry_id, gen_random_uuid(), s.scan_state, s.scan_city, s.counterfeit, true, true
    from jsonb_to_recordset(p_run->'scans') as s(registry_id uuid, scan_state text, scan_city text, counterfeit boolean);
  end if;

  update public.demo_session set revision=revision+1, run_id=next_run,
    generated_at=case when next_run is not null then now() end,
    products=coalesce(p_run->'products','[]'), complaints=coalesce(p_run->'complaints','[]')
  where singleton returning * into current_session;
  update public.demo_session_signal set revision=current_session.revision where singleton;
  return to_jsonb(current_session);
end $$;
revoke all on function public.ll_change_demo_session(integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.ll_change_demo_session(integer,text,jsonb) to service_role;

create or replace function public.ll_report_demo_stock(
  p_run uuid, p_id uuid, p_request uuid, p_state text, p_city text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  current_session public.demo_session;
  batch text;
begin
  select * into current_session from public.demo_session where singleton for update;
  if current_session.run_id is distinct from p_run then raise exception 'Demo run ended'; end if;
  if current_session.complaints @> jsonb_build_array(jsonb_build_object('id',p_request)) then
    return p_request;
  end if;
  select identifier into batch from public.supply_chain_ids
    where id=p_id and demo_run_id=p_run and frozen;
  if not found then raise exception 'This batch is no longer frozen'; end if;
  update public.demo_session set revision=revision+1, complaints=complaints || jsonb_build_array(
    jsonb_build_object('id',p_request,'batch',batch,'state',p_state,'city',p_city,'issue','Frozen stock reported')
  ) where singleton returning * into current_session;
  update public.demo_session_signal set revision=current_session.revision where singleton;
  return p_request;
end $$;
revoke all on function public.ll_report_demo_stock(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.ll_report_demo_stock(uuid,uuid,uuid,text,text) to service_role;
commit;
