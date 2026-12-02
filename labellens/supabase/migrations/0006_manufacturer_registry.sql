begin;
alter table public.product_master_templates add column if not exists sku text;
alter table public.product_master_templates add column if not exists official_mrp numeric;
alter table public.product_master_templates add column if not exists batch_format text;
alter table public.product_master_templates add column if not exists source_scan_id uuid references public.scans(id);
alter table public.product_master_templates add column if not exists master_asset_id uuid references public.image_assets(id);
alter table public.product_master_templates add column if not exists manufacturer_confirmed boolean not null default false;
alter table public.product_master_templates add column if not exists published_at timestamptz;
alter table public.product_master_templates add column if not exists registry_required boolean not null default false;
create unique index if not exists ll_manufacturer_sku on public.product_master_templates(manufacturer_id,upper(sku)) where sku is not null;
create table if not exists public.manufacturer_batches (
  id uuid primary key default gen_random_uuid(),manufacturer_id uuid not null references auth.users(id),
  product_id uuid not null references public.product_master_templates(id),batch_number text not null,
  authorized_states text[] not null check(cardinality(authorized_states) between 1 and 36),
  manufacture_date date not null,expiry_date date not null,dispatch_date date not null,
  dispatch_status text not null check(dispatch_status in ('ACTIVE_IN_TRANSIT','DISTRIBUTED','RECALLED')),
  created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  unique(product_id,batch_number),check(expiry_date>=manufacture_date and dispatch_date between manufacture_date and expiry_date)
);
create table if not exists public.manufacturer_field_events (
  id uuid primary key default gen_random_uuid(),manufacturer_id uuid not null references auth.users(id),
  product_id uuid not null references public.product_master_templates(id) on delete cascade,
  source_record_id uuid not null,source_scan_id uuid references public.scans(id) on delete cascade,
  complaint_id uuid references public.customer_complaints(id) on delete cascade,
  batch_id uuid references public.manufacturer_batches(id),product_name text not null,brand text not null,
  batch_number text not null,scan_state text not null,event_kind text not null check(event_kind in ('FIELD_SCAN','COMPLAINT')),
  alert_type text not null,details text[] not null default '{}',created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
  unique(source_record_id,product_id,event_kind),check((source_scan_id is null)<>(complaint_id is null))
);
create table if not exists public.reference_registry_events(product_id uuid primary key references public.product_master_templates(id) on delete cascade,version bigint not null default 1,updated_at timestamptz not null default now());
create index if not exists ll_batch_owner on public.manufacturer_batches(manufacturer_id,updated_at desc);
create index if not exists ll_event_owner on public.manufacturer_field_events(manufacturer_id,updated_at desc);
do $$ declare t text; begin
  foreach t in array array['manufacturer_batches','manufacturer_field_events','reference_registry_events'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists ll_registry_read on public.%I',t);
    if t='reference_registry_events' then execute format('create policy ll_registry_read on public.%I for select to authenticated using(true)',t);
    else execute format('create policy ll_registry_read on public.%I for select to authenticated using(manufacturer_id=auth.uid() or public.current_role_name()=''inspector'')',t); end if;
    execute format('revoke all on public.%I from anon,authenticated',t);execute format('grant select on public.%I to authenticated',t);execute format('grant all on public.%I to service_role',t);
    if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then execute format('alter publication supabase_realtime add table public.%I',t); end if;
  end loop;
end $$;
create or replace function public.ll_normalize(v text) returns text language sql immutable set search_path='' as $$ select regexp_replace(lower(coalesce(v,'')),'[^a-z0-9]','','g') $$;
create or replace function public.ll_batch_format(v text,f text) returns boolean language sql immutable set search_path='' as $$
 select coalesce(f,'')='' or (f ~ '^[A-Za-z0-9/-]*\{N{1,8}\}$' and upper(left(v,length(split_part(f,'{',1))))=upper(split_part(f,'{',1)) and substring(v from length(split_part(f,'{',1))+1) ~ ('^[0-9]{'||length(substring(f from '\{(N+)\}'))||'}$'))
$$;
create or replace function public.ll_quantity(v text) returns text language plpgsql immutable set search_path='' as $$
declare m text[];n numeric;
begin
  m:=regexp_match(trim(coalesce(v,'')),'^([0-9]+([.][0-9]+)?)[ ]*(kg|g|ml|l)$','i');
  if m is null then return public.ll_normalize(v);end if;
  n:=m[1]::numeric*case when lower(m[3]) in ('kg','l') then 1000 else 1 end;
  return trim(trailing '.' from trim(trailing '0' from to_char(n,'FM999999999990.999999')))||case when lower(m[3]) in ('kg','g') then 'g' else 'ml' end;
end $$;
create or replace function public.ll_scan_evidence(p_scan uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(key,case when key='net_quantity' and coalesce(unit,'')<>'' and position(lower(unit) in lower(coalesce(value,'')))=0 then value||' '||unit else value end order by updated_at,id),'{}') from public.extracted_fields where scan_id=p_scan
$$;

create or replace function public.ll_project_source(p_record uuid,p_complaint boolean default false) returns void language plpgsql security definer set search_path='' as $$
declare e jsonb; state text; name text; brand text; batch_no text; master public.product_master_templates; b public.manufacturer_batches; alert text; reasons text[]; matched uuid[]:='{}'; source public.scans; complaint public.customer_complaints; destinations text[];
begin
  if p_complaint then
    select * into complaint from public.customer_complaints where id=p_record;
    if not found then return; end if;
    e:=public.ll_scan_evidence(complaint.source_scan_id);state:=complaint.scan_state;name:=complaint.product_name;brand:=complaint.brand;batch_no:=upper(trim(complaint.batch_number));
  else
    select * into source from public.scans where id=p_record;
    if not found or source.deleted_at is not null or source.scan_type<>'product' or not exists(select 1 from public.profiles where id=source.owner_id and role='customer') then delete from public.manufacturer_field_events where source_scan_id=p_record;return;end if;
    e:=public.ll_scan_evidence(p_record);state:=source.scan_state;name:=coalesce(e->>'product_name',source.title);brand:=e->>'brand';batch_no:=upper(trim(coalesce(e->>'batch_number','')));
  end if;
  for master in select * from public.product_master_templates t where t.published_at is not null and t.manufacturer_confirmed and t.manufacturer_id is not null and (
    (public.ll_normalize(name)<>'' and public.ll_normalize(name)=public.ll_normalize(t.product_name) and public.ll_normalize(brand)=public.ll_normalize(t.brand_name)) or
    (public.ll_normalize(name)<>'' and public.ll_normalize(name)=public.ll_normalize(t.product_name) and e->>'fssai_license'=t.expected_fssai_license) or
    (exists(select 1 from public.manufacturer_batches x where x.product_id=t.id and x.batch_number=batch_no) and public.ll_normalize(brand)<>'' and public.ll_normalize(brand)=public.ll_normalize(t.brand_name))
  ) loop
    matched:=array_append(matched,master.id);alert:='MATCH';reasons:='{}';
    select * into b from public.manufacturer_batches where product_id=master.id and batch_number=batch_no;
    select coalesce(array_agg(v),'{}') into destinations from jsonb_array_elements_text(master.authorized_states) v;
    if b.id is not null then destinations:=b.authorized_states;end if;
    if (coalesce(e->>'fssai_license','')<>'' and e->>'fssai_license'<>master.expected_fssai_license) or (batch_no<>'' and not public.ll_batch_format(batch_no,master.batch_format)) then alert:='SPEC_MISMATCH';reasons:=array_append(reasons,'Captured specifications differ from the published master.');end if;
    if (public.ll_normalize(name)<>'' and public.ll_normalize(name)<>public.ll_normalize(master.product_name)) or (public.ll_normalize(brand)<>'' and public.ll_normalize(brand)<>public.ll_normalize(master.brand_name)) or (coalesce(e->>'net_quantity','')<>'' and public.ll_quantity(e->>'net_quantity')<>public.ll_quantity(master.golden_extracted_fields->>'net_quantity')) then alert:='SPEC_MISMATCH';reasons:=array_append(reasons,'Product, brand or net quantity differs from the published master.');end if;
    if master.official_mrp is not null and regexp_replace(coalesce(e->>'mrp',''),'[^0-9.]','','g') ~ '^[0-9]+([.][0-9]+)?$' and regexp_replace(e->>'mrp','[^0-9.]','','g')::numeric<>master.official_mrp then alert:='SPEC_MISMATCH';reasons:=array_append(reasons,'Captured MRP differs from the official reference.');end if;
    if master.registry_required and b.id is null and batch_no<>'' then alert:='UNREGISTERED_BATCH';reasons:=array_append(reasons,'Exact batch is not in the registered dispatch ledger.');end if;
    if coalesce(state,'')<>'' and cardinality(destinations)>0 and not(state=any(destinations)) and (b.id is not null or not master.registry_required) then alert:='STATE_DIVERSION';reasons:=array_append(reasons,'Purchase state is outside the registered destinations.');end if;
    if b.expiry_date<(now() at time zone 'Asia/Kolkata')::date then alert:='EXPIRED_BATCH';reasons:=array_append(reasons,'Registered expiry date has passed.');end if;
    if b.dispatch_status='RECALLED' then alert:='RECALLED_BATCH';reasons:=array_append(reasons,'Registered batch is recalled.');end if;
    if p_complaint then reasons:=array_append(reasons,'Customer report: '||complaint.category);if alert='MATCH' then alert:=case when complaint.category='Suspected Counterfeit / Fake' then 'COUNTERFEIT_COMPLAINT' else 'COMPLAINT' end;end if;
    elsif alert='MATCH' and (batch_no='' or coalesce(state,'')='' or coalesce(e->>'fssai_license','')='' or coalesce(e->>'net_quantity','')='') then alert:='REVIEW_REQUIRED';reasons:=array_append(reasons,'Captured evidence is incomplete.');end if;
    if cardinality(reasons)=0 then reasons:=array['Captured attributes match the reference; compare source evidence.'];end if;
    insert into public.manufacturer_field_events(manufacturer_id,product_id,source_record_id,source_scan_id,complaint_id,batch_id,product_name,brand,batch_number,scan_state,event_kind,alert_type,details)
      values(master.manufacturer_id,master.id,p_record,case when not p_complaint then p_record end,case when p_complaint then p_record end,b.id,master.product_name,master.brand_name,batch_no,coalesce(state,''),case when p_complaint then 'COMPLAINT' else 'FIELD_SCAN' end,alert,reasons)
      on conflict(source_record_id,product_id,event_kind) do update set batch_id=excluded.batch_id,batch_number=excluded.batch_number,scan_state=excluded.scan_state,alert_type=excluded.alert_type,details=excluded.details,updated_at=now()
      where (manufacturer_field_events.batch_id,manufacturer_field_events.batch_number,manufacturer_field_events.scan_state,manufacturer_field_events.alert_type,manufacturer_field_events.details) is distinct from (excluded.batch_id,excluded.batch_number,excluded.scan_state,excluded.alert_type,excluded.details);
  end loop;
  delete from public.manufacturer_field_events where source_record_id=p_record and not(product_id=any(matched));
end $$;
create or replace function public.ll_refresh_registry(p_product uuid) returns void language plpgsql security definer set search_path='' as $$
declare r record;
begin
  insert into public.reference_registry_events(product_id) values(p_product) on conflict(product_id) do update set version=reference_registry_events.version+1,updated_at=now();
  -- Publication/dispatch changes are infrequent. Revisit existing sources so a
  -- newly registered reference can match earlier captures and complaints.
  for r in select id from public.scans where scan_type='product' and deleted_at is null loop perform public.ll_project_source(r.id,false);end loop;
  for r in select id from public.customer_complaints loop perform public.ll_project_source(r.id,true);end loop;
end $$;
create or replace function public.ll_source_changed() returns trigger language plpgsql security definer set search_path='' as $$
declare linked record;
begin
  if tg_table_name='customer_complaints' then perform public.ll_project_source(new.id,true);
  elsif tg_table_name='extracted_fields' then
    perform public.ll_project_source(coalesce(new.scan_id,old.scan_id),false);
    for linked in select id from public.customer_complaints where source_scan_id=coalesce(new.scan_id,old.scan_id) loop perform public.ll_project_source(linked.id,true);end loop;
  elsif tg_table_name='scans' then perform public.ll_project_source(new.id,false);
  elsif tg_table_name='product_master_templates' then perform public.ll_refresh_registry(new.id);
  elsif tg_table_name='manufacturer_batches' then perform public.ll_refresh_registry(new.product_id);
  end if;
  return coalesce(new,old);
end $$;
drop trigger if exists ll_registry_scan on public.scans;
create trigger ll_registry_scan after insert or update of status,scan_state,deleted_at on public.scans for each row execute function public.ll_source_changed();
drop trigger if exists ll_registry_field on public.extracted_fields;
create trigger ll_registry_field after insert or update or delete on public.extracted_fields for each row execute function public.ll_source_changed();
drop trigger if exists ll_registry_complaint on public.customer_complaints;
create trigger ll_registry_complaint after insert or update on public.customer_complaints for each row execute function public.ll_source_changed();
drop trigger if exists ll_registry_master on public.product_master_templates;
create trigger ll_registry_master after insert or update on public.product_master_templates for each row execute function public.ll_source_changed();
drop trigger if exists ll_registry_batch on public.manufacturer_batches;
create trigger ll_registry_batch after insert or update on public.manufacturer_batches for each row execute function public.ll_source_changed();

create or replace function public.ll_save_master(p_actor uuid,p_scan uuid,p_template uuid,p_data jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; asset uuid; golden jsonb;
begin
  perform public.ll_require_actor(p_actor,array['manufacturer']);
  if not exists(select 1 from public.scans where id=p_scan and owner_id=p_actor and scan_type='draft_label' and deleted_at is null) then raise exception 'Owned draft label required';end if;
  asset:=(p_data->>'master_asset_id')::uuid;
  if not exists(select 1 from public.image_assets where id=asset and scan_id=p_scan and owner_id=p_actor) then raise exception 'Owned source image required';end if;
  if p_template is not null and not exists(select 1 from public.product_master_templates where id=p_template and manufacturer_id=p_actor) then raise exception 'Owned template required';end if;
  if length(trim(coalesce(p_data->>'product_name','')))<2 or length(trim(coalesce(p_data->>'brand','')))<2 or length(trim(coalesce(p_data->>'sku','')))<2 or coalesce(p_data->>'manufacturer_confirmed','')<>'true' or coalesce(p_data->>'fssai','')!~'^[0-9]{14}$' or coalesce(p_data->>'mrp','')!~'^[0-9]+([.][0-9]{1,2})?$' or jsonb_typeof(p_data->'authorized_states')<>'array' then raise exception 'Invalid master specifications';end if;
  if (p_data->>'mrp')::numeric<=0 or not public.ll_batch_format((p_data->>'batch_prefix')||repeat('0',length(substring(p_data->>'batch_format' from '\{(N+)\}'))),p_data->>'batch_format') then raise exception 'Check MRP and batch format';end if;
  if exists(select 1 from public.manufacturer_batches where product_id=p_template and not public.ll_batch_format(batch_number,p_data->>'batch_format')) then raise exception 'This format would invalidate registered batches';end if;
  select coalesce(jsonb_object_agg(key,value order by updated_at,id),'{}') into golden from public.extracted_fields where scan_id=p_scan and source_asset_id=asset;
  golden:=golden||jsonb_build_object('net_quantity',p_data->>'net_quantity','fssai_license',p_data->>'fssai','product_name',p_data->>'product_name','brand',p_data->>'brand','mrp',p_data->>'mrp');
  if p_template is null then
    insert into public.product_master_templates(manufacturer_id,brand_name,product_name,official_barcode,expected_fssai_license,authorized_states,golden_extracted_fields,sku,official_mrp,batch_format,source_scan_id,master_asset_id,manufacturer_confirmed,published_at,registry_required)
      values(p_actor,p_data->>'brand',p_data->>'product_name',nullif(golden->>'barcode',''),p_data->>'fssai',p_data->'authorized_states',golden,upper(trim(p_data->>'sku')),(p_data->>'mrp')::numeric,p_data->>'batch_format',p_scan,asset,true,now(),true) returning id into result;
  else
    update public.product_master_templates set brand_name=p_data->>'brand',product_name=p_data->>'product_name',expected_fssai_license=p_data->>'fssai',authorized_states=p_data->'authorized_states',golden_extracted_fields=golden,sku=upper(trim(p_data->>'sku')),official_mrp=(p_data->>'mrp')::numeric,batch_format=p_data->>'batch_format',source_scan_id=p_scan,master_asset_id=asset,manufacturer_confirmed=true,published_at=now(),registry_required=true,updated_at=now() where id=p_template returning id into result;
  end if;
  insert into public.audit_events(actor_id,action,target_type,target_id,detail) values(p_actor,'master.published','template',result,jsonb_build_object('source_scan_id',p_scan,'source_asset_id',asset));
  return result;
end $$;
create or replace function public.ll_save_dispatch(p_actor uuid,p_product uuid,p_data jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare master public.product_master_templates; n text; states text[]; total integer:=0;
begin
  perform public.ll_require_actor(p_actor,array['manufacturer']);
  select * into master from public.product_master_templates where id=p_product and manufacturer_id=p_actor and published_at is not null for update;
  if not found then raise exception 'Owned published master required';end if;
  if jsonb_typeof(p_data->'batch_numbers')<>'array' or jsonb_array_length(p_data->'batch_numbers') not between 1 and 100 or jsonb_typeof(p_data->'authorized_states')<>'array' then raise exception 'Invalid batch range';end if;
  select array_agg(distinct v) into states from jsonb_array_elements_text(p_data->'authorized_states') v;
  if cardinality(states) not between 1 and 36 then raise exception 'Choose destinations';end if;
  for n in select distinct upper(v) from jsonb_array_elements_text(p_data->'batch_numbers') v loop
    if not public.ll_batch_format(n,master.batch_format) or n!~'^[A-Z0-9/-]{2,80}$' then raise exception 'Batch does not match master format';end if;
    if exists(select 1 from public.manufacturer_batches where product_id=p_product and batch_number=n and dispatch_status='RECALLED') and p_data->>'dispatch_status'<>'RECALLED' then raise exception 'A recalled dispatch cannot be silently released';end if;
    insert into public.manufacturer_batches(manufacturer_id,product_id,batch_number,authorized_states,manufacture_date,expiry_date,dispatch_date,dispatch_status)
      values(p_actor,p_product,n,states,(p_data->>'manufacture_date')::date,(p_data->>'expiry_date')::date,(p_data->>'dispatch_date')::date,p_data->>'dispatch_status')
      on conflict(product_id,batch_number) do update set authorized_states=excluded.authorized_states,manufacture_date=excluded.manufacture_date,expiry_date=excluded.expiry_date,dispatch_date=excluded.dispatch_date,dispatch_status=excluded.dispatch_status,updated_at=now();total:=total+1;
  end loop;
  insert into public.audit_events(actor_id,action,target_type,target_id,detail) values(p_actor,'batch.dispatch_saved','template',p_product,jsonb_build_object('batch_count',total,'status',p_data->>'dispatch_status'));
  return total;
end $$;
revoke all on function public.ll_scan_evidence(uuid),public.ll_project_source(uuid,boolean),public.ll_refresh_registry(uuid),public.ll_source_changed(),public.ll_save_master(uuid,uuid,uuid,jsonb),public.ll_save_dispatch(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ll_save_master(uuid,uuid,uuid,jsonb),public.ll_save_dispatch(uuid,uuid,jsonb) to service_role;
commit;
