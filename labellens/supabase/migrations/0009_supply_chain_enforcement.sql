begin;
create table if not exists public.supply_chain_ids (
  id uuid primary key default gen_random_uuid(), identifier text not null,
  kind text not null check(kind in ('BATCH','SERIAL')), product_name text not null,
  manufacturer_id uuid references auth.users(id), batch_registry_id uuid unique references public.manufacturer_batches(id) on delete cascade,
  origin_plant text not null, distributor_name text not null, authorized_state text not null, authorized_city text not null,
  origin_proof text not null default '', frozen boolean not null default false, freeze_reason text not null default '',
  frozen_by uuid references auth.users(id), frozen_by_role text, seized boolean not null default false,
  previous_dispatch_status text, version bigint not null default 0, is_demo boolean not null default false,
  updated_at timestamptz not null default now(),
  check(not seized or frozen), check(not frozen or length(freeze_reason)>=5),
  check(is_demo or manufacturer_id is not null)
);
create unique index if not exists ll_chain_identifier_owner on public.supply_chain_ids(manufacturer_id,identifier) where not is_demo and batch_registry_id is null;
create unique index if not exists ll_chain_demo_identifier on public.supply_chain_ids(identifier) where is_demo and batch_registry_id is null;
create table if not exists public.supply_chain_scans (
  id uuid primary key default gen_random_uuid(), registry_id uuid not null references public.supply_chain_ids(id) on delete cascade,
  actor_id uuid references auth.users(id), request_id uuid not null, scan_state text not null, scan_city text not null,
  counterfeit boolean not null default false, frozen_at_scan boolean not null default false,
  is_demo boolean not null default false, simulated boolean not null default false, created_at timestamptz not null default now(),
  unique(actor_id,request_id)
);
create index if not exists ll_chain_scan_registry on public.supply_chain_scans(registry_id);
create table if not exists public.supply_chain_actions (
  id uuid primary key default gen_random_uuid(),registry_id uuid not null references public.supply_chain_ids(id),
  actor_id uuid not null references auth.users(id), actor_role text not null,
  frozen boolean not null, reason text not null, seized boolean not null, version bigint not null, created_at timestamptz not null default now()
);
-- No browser writes: all mutations use authorized server routes and atomic RPCs.
alter table public.supply_chain_ids enable row level security;
alter table public.supply_chain_scans enable row level security;
alter table public.supply_chain_actions enable row level security;
revoke all on public.supply_chain_ids,public.supply_chain_scans,public.supply_chain_actions from anon,authenticated;
grant select on public.supply_chain_ids to authenticated;
drop policy if exists ll_chain_read on public.supply_chain_ids;
create policy ll_chain_read on public.supply_chain_ids for select to authenticated using(true);
grant all on public.supply_chain_ids,public.supply_chain_scans,public.supply_chain_actions to service_role;
do $$ begin if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='supply_chain_ids') then alter publication supabase_realtime add table public.supply_chain_ids;end if;end $$;
-- A notification contains no customer evidence. Demo sessions also refresh through authenticated polling.
alter table public.supply_chain_ids replica identity full;

create or replace function public.ll_sync_chain_batch() returns trigger language plpgsql security definer set search_path='' as $$
declare v_master public.product_master_templates;
begin
  select * into v_master from public.product_master_templates where id=new.product_id;
  insert into public.supply_chain_ids(identifier,kind,product_name,manufacturer_id,batch_registry_id,origin_plant,distributor_name,authorized_state,authorized_city,origin_proof,frozen,freeze_reason,frozen_by_role,previous_dispatch_status)
  values(new.batch_number,'BATCH',v_master.product_name,new.manufacturer_id,new.id,'Origin not recorded','Distributor not recorded',new.authorized_states[1],'',
    'Published master '||new.product_id::text||'; manufacturer '||new.manufacturer_id::text,
    new.dispatch_status='RECALLED',case when new.dispatch_status='RECALLED' then 'Recall recorded in manufacturer batch registry' else '' end,
    case when new.dispatch_status='RECALLED' then 'inspector' end,'DISTRIBUTED')
  on conflict(batch_registry_id) do update set
    product_name=excluded.product_name,authorized_state=case when supply_chain_ids.authorized_state=any(new.authorized_states) then supply_chain_ids.authorized_state else new.authorized_states[1] end,
    frozen=case when new.dispatch_status='RECALLED' then true else supply_chain_ids.frozen end,
    freeze_reason=case when new.dispatch_status='RECALLED' and not supply_chain_ids.frozen then excluded.freeze_reason else supply_chain_ids.freeze_reason end,
    frozen_by_role=case when new.dispatch_status='RECALLED' and not supply_chain_ids.frozen then 'inspector' else supply_chain_ids.frozen_by_role end,
    version=supply_chain_ids.version+1,updated_at=now();
  return new;
end $$;
drop trigger if exists ll_chain_batch_sync on public.manufacturer_batches;
create trigger ll_chain_batch_sync after insert or update of dispatch_status,authorized_states on public.manufacturer_batches for each row execute function public.ll_sync_chain_batch();
-- Backfill existing declarations without fabricating missing origin or distributor evidence.
update public.manufacturer_batches set dispatch_status=dispatch_status;

create or replace function public.ll_register_chain_id(p_actor uuid,p_data jsonb,p_demo boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.supply_chain_ids;
begin
  if not exists(select 1 from public.profiles where id=p_actor and role='manufacturer') then raise exception 'Manufacturer role required';end if;
  if coalesce(p_data->>'originPlant','')='' or coalesce(p_data->>'distributorName','')='' or coalesce(p_data->>'authorizedState','')='' or coalesce(p_data->>'authorizedCity','')='' then raise exception 'Complete all route declarations';end if;
  if p_data->>'id' is not null then
    select * into v from public.supply_chain_ids where id=(p_data->>'id')::uuid for update;
    if not found or v.manufacturer_id is distinct from p_actor or v.is_demo<>p_demo then raise exception 'Owned registry ID required';end if;
    if v.version<>(p_data->>'expectedVersion')::bigint or p_data->>'expectedVersion' is null then raise exception using errcode='40001',message='Registry changed on another device';end if;
    if v.identifier<>p_data->>'identifier' then raise exception 'Registered identifier cannot be renamed';end if;
    if v.batch_registry_id is not null and not exists(select 1 from public.manufacturer_batches where id=v.batch_registry_id and p_data->>'authorizedState'=any(authorized_states)) then raise exception 'State must be in the registered batch destinations';end if;
    update public.supply_chain_ids set origin_plant=p_data->>'originPlant',distributor_name=p_data->>'distributorName',authorized_state=p_data->>'authorizedState',authorized_city=p_data->>'authorizedCity',version=version+1,updated_at=now() where id=v.id returning * into v;
  else
    if p_data->>'identifier' !~ '^(BATCH|SN)-[A-Z0-9/-]{1,74}$' then raise exception 'Use a BATCH- or SN- identifier';end if;
    insert into public.supply_chain_ids(identifier,kind,product_name,manufacturer_id,origin_plant,distributor_name,authorized_state,authorized_city,origin_proof,is_demo)
    values(p_data->>'identifier',case when p_data->>'identifier' like 'SN-%' then 'SERIAL' else 'BATCH' end,p_data->>'productName',p_actor,p_data->>'originPlant',p_data->>'distributorName',p_data->>'authorizedState',p_data->>'authorizedCity',case when p_demo then 'Simulated manufacturer declaration by ' else 'Manufacturer declaration by ' end||p_actor::text,p_demo) returning * into v;
  end if;
  return to_jsonb(v);
end $$;
create or replace function public.ll_freeze_chain_id(p_actor uuid,p_role text,p_demo boolean,p_id uuid,p_version bigint,p_frozen boolean,p_reason text,p_seized boolean default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.supply_chain_ids; v_status text;
begin
  if p_role not in ('manufacturer','inspector') or not exists(select 1 from public.profiles where id=p_actor and role::text=p_role) then raise exception 'Required role missing';end if;
  select * into v from public.supply_chain_ids where id=p_id for update;
  if not found or v.is_demo<>p_demo then raise exception 'Registry ID not available in this workspace';end if;
  if p_role='manufacturer' and not v.is_demo and v.manufacturer_id<>p_actor then raise exception 'Owned registry ID required';end if;
  if v.version<>p_version then raise exception using errcode='40001',message='Recall changed on another device';end if;
  if p_frozen and length(trim(p_reason))<5 then raise exception 'Freeze reason required';end if;
  if p_role<>'inspector' and (p_seized is not null or (v.frozen and v.frozen_by_role='inspector')) then raise exception 'Inspector action required to change a regulator hold';end if;
  if not p_frozen and coalesce(p_seized,v.seized) then raise exception 'Release seizure before unfreezing';end if;
  if v.batch_registry_id is not null then
    select dispatch_status into v_status from public.manufacturer_batches where id=v.batch_registry_id for update;
  end if;
  update public.supply_chain_ids set frozen=p_frozen,freeze_reason=case when p_frozen then trim(p_reason) else '' end,
    frozen_by=p_actor,frozen_by_role=p_role,seized=coalesce(p_seized,seized),
    previous_dispatch_status=case when p_frozen and not v.frozen and v_status<>'RECALLED' then v_status else previous_dispatch_status end,
    version=version+1,updated_at=now() where id=p_id;
  if v.batch_registry_id is not null then
    update public.manufacturer_batches set dispatch_status=case when p_frozen then 'RECALLED' else coalesce(v.previous_dispatch_status,'DISTRIBUTED') end,updated_at=now() where id=v.batch_registry_id;
  end if;
  select * into v from public.supply_chain_ids where id=p_id;
  insert into public.supply_chain_actions(registry_id,actor_id,actor_role,frozen,reason,seized,version) values(p_id,p_actor,p_role,p_frozen,p_reason,v.seized,v.version);
  return to_jsonb(v);
end $$;
create or replace function public.ll_verify_chain_id(p_actor uuid,p_demo boolean,p_id uuid,p_state text,p_city text,p_request uuid,p_counterfeit boolean default false,p_simulated boolean default false) returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.supply_chain_ids; s public.supply_chain_scans;
begin
  if not exists(select 1 from public.profiles where id=p_actor) then raise exception 'Account required';end if;
  select * into v from public.supply_chain_ids where id=p_id for update;
  if not found or v.is_demo<>p_demo then raise exception 'Registry ID not available in this workspace';end if;
  if not p_demo and (p_counterfeit or p_simulated) then raise exception 'Demo simulation required';end if;
  if length(trim(p_state))<2 or length(trim(p_city))<2 then raise exception 'Scan location required';end if;
  insert into public.supply_chain_scans(registry_id,actor_id,request_id,scan_state,scan_city,counterfeit,frozen_at_scan,is_demo,simulated)
    values(p_id,p_actor,p_request,p_state,p_city,p_counterfeit,v.frozen,p_demo,p_simulated) on conflict(actor_id,request_id) do nothing;
  select * into s from public.supply_chain_scans where actor_id=p_actor and request_id=p_request;
  if s.registry_id<>p_id or s.scan_state<>p_state or s.scan_city<>p_city then raise exception 'Request ID already used for another scan';end if;
  return jsonb_build_object('registry',to_jsonb(v),'frozen_at_scan',s.frozen_at_scan);
end $$;
create or replace function public.ll_save_chain_dispatch(p_actor uuid,p_product uuid,p_data jsonb,p_route jsonb,p_demo boolean default false) returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if coalesce(p_route->>'originPlant','')='' or coalesce(p_route->>'distributorName','')='' or coalesce(p_route->>'authorizedCity','')='' then raise exception 'Complete route declarations';end if;
  if not exists(select 1 from jsonb_array_elements_text(p_data->'authorized_states') s where s=p_route->>'authorizedState') then raise exception 'Route state must be a dispatch destination';end if;
  n:=public.ll_save_dispatch(p_actor,p_product,p_data);
  update public.supply_chain_ids c set origin_plant=p_route->>'originPlant',distributor_name=p_route->>'distributorName',authorized_state=p_route->>'authorizedState',authorized_city=p_route->>'authorizedCity',is_demo=p_demo,version=c.version+1,updated_at=now()
  from public.manufacturer_batches b where c.batch_registry_id=b.id and b.product_id=p_product and b.manufacturer_id=p_actor and b.batch_number in(select jsonb_array_elements_text(p_data->'batch_numbers'));
  return n;
end $$;
revoke all on function public.ll_save_chain_dispatch(uuid,uuid,jsonb,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.ll_save_chain_dispatch(uuid,uuid,jsonb,jsonb,boolean) to service_role;
revoke all on function public.ll_sync_chain_batch(),public.ll_register_chain_id(uuid,jsonb,boolean),public.ll_freeze_chain_id(uuid,text,boolean,uuid,bigint,boolean,text,boolean),public.ll_verify_chain_id(uuid,boolean,uuid,text,text,uuid,boolean,boolean) from public,anon,authenticated;
grant execute on function public.ll_register_chain_id(uuid,jsonb,boolean),public.ll_freeze_chain_id(uuid,text,boolean,uuid,bigint,boolean,text,boolean),public.ll_verify_chain_id(uuid,boolean,uuid,text,text,uuid,boolean,boolean) to service_role;

insert into public.supply_chain_ids(id,identifier,kind,product_name,origin_plant,distributor_name,authorized_state,authorized_city,origin_proof,is_demo)
select ('90000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
  case when n>100 then 'SN-'||lpad((n-100)::text,3,'0') else 'BATCH-'||lpad(n::text,3,'0') end,
  case when n>100 then 'SERIAL' else 'BATCH' end,case when n>100 then 'Demo high-value unit' else 'Demo regional product' end,
  'Peenya Plant, Bengaluru, Karnataka',
  (array['Deccan Agro Logistics','Western Coast Distributors','Southern Retail Corp','Metro Luxe Supply'])[(n-1)%4+1],
  (array['Karnataka','Maharashtra','Tamil Nadu','Delhi'])[(n-1)%4+1],
  (array['Bengaluru','Mumbai','Chennai','New Delhi'])[(n-1)%4+1],
  'Simulated manufacturer declaration — no physical origin certification',true
from generate_series(1,120) n on conflict(id) do nothing;
insert into public.supply_chain_scans(id,registry_id,request_id,scan_state,scan_city,counterfeit,is_demo,simulated,created_at)
select ('91000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,i.id,gen_random_uuid(),
  case when (n-1)%3=0 then 'West Bengal' else i.authorized_state end,
  case when (n-1)%3=0 then 'Kolkata' else i.authorized_city end,(n-1)%11=0,true,true,'2026-01-01T10:00:00Z'
from generate_series(1,120) n join public.supply_chain_ids i on i.id=('90000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid on conflict(id) do nothing;
commit;
