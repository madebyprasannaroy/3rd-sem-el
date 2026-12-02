begin;
create table if not exists public.customer_complaints (
  id uuid primary key default gen_random_uuid(),owner_id uuid not null references auth.users(id),
  source_scan_id uuid references public.scans(id),request_id uuid not null,
  product_name text not null,brand text not null,batch_number text not null default '',
  scan_state text not null,city text not null,category text not null,description text not null,
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  unique(owner_id,request_id),check(length(description) between 20 and 4000)
);
create table if not exists public.complaint_assets (
  id uuid primary key default gen_random_uuid(),complaint_id uuid not null references public.customer_complaints(id) on delete cascade,
  owner_id uuid not null references auth.users(id),panel text not null default 'front',storage_key text not null unique,
  created_at timestamptz not null default now(),
  check(split_part(storage_key,'/',1)=owner_id::text and split_part(storage_key,'/',2)=complaint_id::text)
);
alter table public.customer_complaints enable row level security;
alter table public.complaint_assets enable row level security;
drop policy if exists ll_complaint_read on public.customer_complaints;
create policy ll_complaint_read on public.customer_complaints for select to authenticated using(owner_id=auth.uid() or public.current_role_name()='inspector');
drop policy if exists ll_complaint_asset_read on public.complaint_assets;
create policy ll_complaint_asset_read on public.complaint_assets for select to authenticated using(owner_id=auth.uid() or public.current_role_name()='inspector');
revoke all on public.customer_complaints,public.complaint_assets from anon,authenticated;
grant select on public.customer_complaints,public.complaint_assets to authenticated;
grant all on public.customer_complaints,public.complaint_assets to service_role;
create index if not exists ll_complaint_owner on public.customer_complaints(owner_id,created_at desc);
create index if not exists ll_complaint_state on public.customer_complaints(scan_state,created_at desc);
create or replace function public.ll_submit_complaint(p_actor uuid,p_data jsonb,p_request uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; linked uuid;
begin
  perform public.ll_require_actor(p_actor,array['customer']);
  if p_request is null or length(trim(coalesce(p_data->>'productName',''))) not between 1 and 120 or length(trim(coalesce(p_data->>'brand',''))) not between 1 and 120 or length(trim(coalesce(p_data->>'city',''))) not between 1 and 120 or length(trim(coalesce(p_data->>'description',''))) not between 20 and 4000 or length(coalesce(p_data->>'batch',''))>120 or coalesce(p_data->>'state','')='' or coalesce(p_data->>'category','')='' then raise exception 'Complete all complaint fields'; end if;
  select id into result from public.customer_complaints where owner_id=p_actor and request_id=p_request;
  if result is not null then return result; end if;
  linked:=nullif(p_data->>'scanId','')::uuid;
  if linked is not null and not exists(select 1 from public.scans where id=linked and owner_id=p_actor and scan_type='product' and deleted_at is null) then raise exception 'Linked scan must belong to this account'; end if;
  insert into public.customer_complaints(owner_id,source_scan_id,request_id,product_name,brand,batch_number,scan_state,city,category,description)
    values(p_actor,linked,p_request,trim(p_data->>'productName'),trim(p_data->>'brand'),coalesce(p_data->>'batch',''),p_data->>'state',trim(p_data->>'city'),p_data->>'category',trim(p_data->>'description'))
    on conflict(owner_id,request_id) do nothing returning id into result;
  if result is null then select id into result from public.customer_complaints where owner_id=p_actor and request_id=p_request; return result; end if;
  insert into public.audit_events(actor_id,action,target_type,target_id,detail) values(p_actor,'complaint.submitted','complaint',result,jsonb_build_object('source_scan_id',linked));
  return result;
end $$;
revoke all on function public.ll_submit_complaint(uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.ll_submit_complaint(uuid,jsonb,uuid) to service_role;
do $$ declare t text; begin
  foreach t in array array['customer_complaints','complaint_assets','scan_reviews'] loop
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then execute format('alter publication supabase_realtime add table public.%I',t); end if;
  end loop;
end $$;
commit;
