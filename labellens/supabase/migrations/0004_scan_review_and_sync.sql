-- Additive upgrade: preserves owner_id, profiles.id, enums and existing policies.
begin;
alter table public.scans add column if not exists scan_state text;
alter table public.scans add column if not exists scan_city text;
alter table public.scans add column if not exists request_id uuid;
alter table public.scans add column if not exists offline_id text;
alter table public.scans add column if not exists extraction_metadata jsonb not null default '{}';
alter table public.scans add column if not exists field_revision bigint not null default 0;
alter table public.scans add column if not exists deleted_at timestamptz;
alter table public.scans add column if not exists processing_started_at timestamptz;
alter table public.image_assets add column if not exists upload_key text;
create unique index if not exists ll_asset_upload on public.image_assets(scan_id,upload_key);
alter table public.extracted_fields add column if not exists bounding_box jsonb;
alter table public.extracted_fields add column if not exists reviewed_value boolean not null default false;
update public.extracted_fields f set reviewed_value=true where not reviewed_value and exists(select 1 from public.field_edits e where e.field_id=f.id);
create unique index if not exists ll_scan_request on public.scans(owner_id,request_id) where request_id is not null;
create unique index if not exists ll_scan_offline on public.scans(owner_id,offline_id) where offline_id is not null;
create table if not exists public.scan_reviews (
  scan_id uuid primary key references public.scans(id) on delete cascade,
  owner_id uuid not null references auth.users(id), confirmed boolean not null default false,
  basis text not null default 'unknown' check(basis in ('unknown','100g','100ml','serving')),
  serving_size text not null default '', version integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.scan_reviews enable row level security;
drop policy if exists ll_review_read on public.scan_reviews;
create policy ll_review_read on public.scan_reviews for select to authenticated using(owner_id=auth.uid() or public.current_role_name()='inspector');
revoke all on public.scan_reviews from anon,authenticated;
grant select on public.scan_reviews to authenticated;
grant all on public.scan_reviews to service_role;
-- Preserve provisioned roles; new ordinary accounts receive the same customer
-- default used by the existing session helper, never a role from user metadata.
create or replace function public.ll_provision_profile() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.profiles(id,role) values(new.id,'customer') on conflict(id) do nothing;
  return new;
end $$;
drop trigger if exists ll_user_profile on auth.users;
create trigger ll_user_profile after insert on auth.users for each row execute function public.ll_provision_profile();
insert into public.profiles(id,role) select id,'customer' from auth.users on conflict(id) do nothing;
revoke all on function public.ll_provision_profile() from public,anon,authenticated;

create or replace function public.ll_require_actor(p_actor uuid,p_roles text[]) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select 1 from public.profiles where id=p_actor and role::text=any(p_roles)) then raise exception 'A provisioned account with the required role is needed'; end if;
end $$;
revoke all on function public.ll_require_actor(uuid,text[]) from public,anon,authenticated;

create or replace function public.ll_create_scan(p_actor uuid,p_title text,p_type text,p_request uuid,p_state text default null,p_city text default null,p_offline text default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  perform public.ll_require_actor(p_actor,array['customer','manufacturer','inspector']);
  if length(coalesce(p_title,''))>120 or p_type not in ('product','draft_label') or length(coalesce(p_offline,''))>200 then raise exception 'Invalid scan'; end if;
  if p_request is not null then select id into result from public.scans where owner_id=p_actor and request_id=p_request; end if;
  if result is null and p_offline is not null then select id into result from public.scans where owner_id=p_actor and offline_id=p_offline; end if;
  if result is null and coalesce(p_offline,'') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then select id into result from public.scans where id=p_offline::uuid and owner_id=p_actor;end if;
  if result is not null then return result; end if;
  insert into public.scans(owner_id,title,scan_type,request_id,scan_state,scan_city,offline_id)
    values(p_actor,nullif(trim(p_title),''),p_type,p_request,p_state,p_city,p_offline)
    on conflict do nothing returning id into result;
  if result is null then select id into result from public.scans where owner_id=p_actor and ((p_request is not null and request_id=p_request) or (p_offline is not null and offline_id=p_offline)); end if;
  if result is null then raise exception 'Unable to create this operation'; end if;
  return result;
end $$;

create or replace function public.ll_save_review(p_actor uuid,p_scan uuid,p_fields jsonb,p_basis text,p_serving text,p_confirmed boolean,p_expected integer default null) returns integer
language plpgsql security definer set search_path='' as $$
declare scan public.scans; revision integer; item record; field_id uuid;
begin
  perform public.ll_require_actor(p_actor,array['customer']);
  select * into scan from public.scans where id=p_scan and owner_id=p_actor and scan_type='product' and deleted_at is null for update;
  if not found or scan.status not in ('needs_review','reviewed') then raise exception 'This owned scan is not ready for review'; end if;
  if jsonb_typeof(p_fields)<>'object' or p_basis not in ('unknown','100g','100ml','serving') or length(coalesce(p_serving,''))>120 or p_confirmed is null then raise exception 'Invalid review'; end if;
  insert into public.scan_reviews(scan_id,owner_id) values(p_scan,p_actor) on conflict do nothing;
  perform set_config('labellens.actor',p_actor::text,true);
  select version into revision from public.scan_reviews where scan_id=p_scan for update;
  if p_expected is not null and revision<>p_expected then raise exception 'Review changed on another device' using errcode='40001'; end if;
  for item in select key,value from jsonb_each_text(p_fields) loop
    if item.key<>all(array['product_name','brand','batch_number','fssai_license','net_quantity','mrp','taxes','date_of_manufacture','expiry_date','manufacturer','manufacturer_address','customer_care','ingredients','total_sugar_g','added_sugar_g','sodium_mg','saturated_fat_g','trans_fat_g','country_of_origin','unit_sale_price','barcode','qr_code_data','allergens','veg_non_veg','energy_kcal','protein_g','carbohydrates_g','total_fat_g','dietary_fiber_g','serving_size','nutrition_basis']) or length(coalesce(item.value,''))>4000 then raise exception 'Invalid review field'; end if;
    select id into field_id from public.extracted_fields where scan_id=p_scan and key=item.key order by updated_at desc,id limit 1;
    if field_id is null then
      insert into public.extracted_fields(scan_id,key,value,status,reviewed_value) values(p_scan,item.key,item.value,'uncertain',true);
      insert into public.audit_events(actor_id,action,target_type,target_id,detail) values(p_actor,'field.reviewed','scan',p_scan,jsonb_build_object('key',item.key,'new',item.value));
    else
      update public.extracted_fields set value=item.value,unit=null,reviewed_value=true where id=field_id;
    end if;
  end loop;
  update public.scan_reviews set confirmed=p_confirmed,basis=p_basis,serving_size=coalesce(p_serving,''),version=revision+1,updated_at=now() where scan_id=p_scan;
  update public.scans set status=case when p_confirmed then 'reviewed'::public.scan_status else 'needs_review'::public.scan_status end where id=p_scan;
  insert into public.audit_events(actor_id,action,target_type,target_id,detail) values(p_actor,'scan.review_saved','scan',p_scan,jsonb_build_object('confirmed',p_confirmed,'version',revision+1));
  return revision+1;
end $$;

create or replace function public.ll_invalidate_review() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.value is distinct from old.value then
    if coalesce(current_setting('labellens.extraction',true),'')<>'true' then new.reviewed_value:=true; end if;
    update public.scan_reviews set confirmed=false,version=version+1,updated_at=now() where scan_id=new.scan_id;
    update public.scans set field_revision=field_revision+1 where id=new.scan_id;
  end if;
  return new;
end $$;
drop trigger if exists ll_review_invalidation on public.extracted_fields;
create trigger ll_review_invalidation before update of value on public.extracted_fields for each row execute function public.ll_invalidate_review();

-- Add actor attribution for existing privileged correction paths. The existing
-- field_edits/audit trigger is retained and remains the single history writer.
create or replace function public.audit_field_edit() returns trigger language plpgsql security definer set search_path=public as $$
declare actor uuid;
begin
  if new.value is distinct from old.value then
    actor:=coalesce(auth.uid(),nullif(current_setting('labellens.actor',true),'')::uuid);
    insert into field_edits(field_id,scan_id,old_value,new_value,edited_by) values(new.id,new.scan_id,old.value,new.value,actor);
    insert into audit_events(actor_id,action,target_type,target_id,detail) values(actor,'field.corrected','extracted_field',new.id,jsonb_build_object('key',new.key,'old',old.value,'new',new.value));
  end if;
  return new;
end $$;
create or replace function public.ll_correct_field(p_actor uuid,p_scan uuid,p_field uuid,p_value text) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  perform public.ll_require_actor(p_actor,array['customer','manufacturer','inspector']);
  if length(trim(p_value)) not between 1 and 500 or not exists(select 1 from public.scans where id=p_scan and (owner_id=p_actor or exists(select 1 from public.profiles where id=p_actor and role='inspector'))) then raise exception 'Owned scan or inspector permission required'; end if;
  perform set_config('labellens.actor',p_actor::text,true);
  update public.extracted_fields set value=trim(p_value),reviewed_value=true where id=p_field and scan_id=p_scan returning jsonb_build_object('id',id,'value',value) into result;
  if result is null then raise exception 'Field not found'; end if;
  return result;
end $$;
revoke all on function public.ll_create_scan(uuid,text,text,uuid,text,text,text),public.ll_save_review(uuid,uuid,jsonb,text,text,boolean,integer),public.ll_correct_field(uuid,uuid,uuid,text),public.ll_invalidate_review() from public,anon,authenticated;
grant execute on function public.ll_create_scan(uuid,text,text,uuid,text,text,text),public.ll_save_review(uuid,uuid,jsonb,text,text,boolean,integer),public.ll_correct_field(uuid,uuid,uuid,text) to service_role;

create or replace function public.ll_commit_extraction(p_actor uuid,p_scan uuid,p_fields jsonb,p_metadata jsonb default '{}') returns boolean language plpgsql security definer set search_path='' as $$
declare f jsonb; previous public.extracted_fields; source_id uuid;
begin
  perform public.ll_require_actor(p_actor,array['customer','manufacturer','inspector']);
  perform 1 from public.scans where id=p_scan and (owner_id=p_actor or exists(select 1 from public.profiles where id=p_actor and role='inspector')) for update;
  if not found then raise exception 'Owned scan required';end if;
  if jsonb_typeof(p_fields)<>'array' or jsonb_array_length(p_fields)>300 then raise exception 'Invalid extracted fields';end if;
  perform set_config('labellens.extraction','true',true);
  perform set_config('labellens.actor',p_actor::text,true);
  for f in select value from jsonb_array_elements(p_fields) loop
    if length(coalesce(f->>'key','')) not between 1 and 120 or length(coalesce(f->>'value',''))>12000 then raise exception 'Invalid field';end if;
    source_id:=nullif(f->>'source_asset_id','')::uuid;
    if source_id is not null and not exists(select 1 from public.image_assets where id=source_id and scan_id=p_scan) then raise exception 'Invalid source asset';end if;
    select * into previous from public.extracted_fields where scan_id=p_scan and key=f->>'key' order by updated_at desc,id limit 1;
    if found and previous.reviewed_value then continue;end if;
    if previous.id is null then
      insert into public.extracted_fields(scan_id,key,value,unit,confidence,status,source_asset_id,bounding_box) values(p_scan,f->>'key',f->>'value',f->>'unit',(f->>'confidence')::numeric,coalesce(f->>'status','uncertain')::public.field_status,source_id,f->'bounding_box');
    else
      update public.extracted_fields set value=f->>'value',unit=f->>'unit',confidence=(f->>'confidence')::numeric,status=coalesce(f->>'status','uncertain')::public.field_status,source_asset_id=coalesce(source_id,previous.source_asset_id),bounding_box=coalesce(nullif(f->'bounding_box','null'::jsonb),previous.bounding_box) where id=previous.id;
    end if;
  end loop;
  update public.scans set extraction_metadata=extraction_metadata||p_metadata,status=case when exists(select 1 from public.scan_reviews where scan_id=p_scan and confirmed) then 'reviewed'::public.scan_status else 'needs_review'::public.scan_status end,processing_started_at=null where id=p_scan;
  perform set_config('labellens.extraction','false',true);
  return true;
end $$;
revoke all on function public.ll_commit_extraction(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.ll_commit_extraction(uuid,uuid,jsonb,jsonb) to service_role;
create or replace function public.ll_manage_scan(p_actor uuid,p_scan uuid,p_patch jsonb,p_expected timestamptz default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare previous public.scans; result jsonb;
begin
  perform public.ll_require_actor(p_actor,array['customer','manufacturer','inspector']);
  select * into previous from public.scans where id=p_scan and owner_id=p_actor for update;
  if not found then raise exception 'Owned scan required';end if;
  if p_expected is not null and previous.updated_at<>p_expected then raise exception 'Record changed' using errcode='40001';end if;
  if p_patch ? 'title' and length(trim(p_patch->>'title')) not between 1 and 120 then raise exception 'Title must have 1–120 characters';end if;
  update public.scans set title=case when p_patch ? 'title' then trim(p_patch->>'title') else title end,
    deleted_at=case when p_patch ? 'archived' then case when (p_patch->>'archived')::boolean then now() else null end else deleted_at end where id=p_scan;
  select jsonb_build_object('id',id,'title',title,'updated_at',updated_at,'archived',deleted_at is not null) into result from public.scans where id=p_scan;
  insert into public.audit_events(actor_id,action,target_type,target_id,detail) values(p_actor,'scan.organized','scan',p_scan,p_patch);
  return result;
end $$;
revoke all on function public.ll_manage_scan(uuid,uuid,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.ll_manage_scan(uuid,uuid,jsonb,timestamptz) to service_role;
commit;
