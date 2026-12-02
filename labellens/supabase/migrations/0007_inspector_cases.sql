begin;
create table if not exists public.inspector_cases (
  id uuid primary key references public.customer_complaints(id) on delete cascade,
  status text not null default 'UNRESOLVED' check(status in ('UNRESOLVED','UNDER_INVESTIGATION','CONFIRMED_COUNTERFEIT','RECALLED','RESOLVED','DISMISSED')),
  confirmed_counterfeit boolean not null default false,note text not null default '',version integer not null default 0,
  updated_by uuid references auth.users(id),updated_at timestamptz not null default now()
);
create table if not exists public.inspector_case_actions (
  id uuid primary key default gen_random_uuid(),complaint_id uuid not null references public.customer_complaints(id),actor_id uuid not null references auth.users(id),
  request_id uuid not null,action text not null,note text not null,batch_id uuid references public.manufacturer_batches(id),case_version integer not null,
  created_at timestamptz not null default now(),unique(actor_id,request_id)
);
create table if not exists public.inspector_dataset_version(id boolean primary key default true check(id),version bigint not null default 0,updated_at timestamptz not null default now());
insert into public.inspector_dataset_version(id) values(true) on conflict do nothing;
do $$ declare t text; begin
  foreach t in array array['inspector_cases','inspector_case_actions','inspector_dataset_version'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('drop policy if exists ll_inspector_read on public.%I',t);
    execute format('create policy ll_inspector_read on public.%I for select to authenticated using(public.current_role_name()=''inspector'')',t);
    execute format('revoke all on public.%I from anon,authenticated',t);execute format('grant select on public.%I to authenticated',t);execute format('grant all on public.%I to service_role',t);
    if t<>'inspector_case_actions' and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then execute format('alter publication supabase_realtime add table public.%I',t);end if;
  end loop;
end $$;
create or replace function public.ll_dataset_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.inspector_dataset_version set version=version+1,updated_at=now() where id=true;
  if tg_table_name='customer_complaints' and tg_op='INSERT' then insert into public.inspector_cases(id) values(new.id) on conflict do nothing;end if;
  return coalesce(new,old);
end $$;
do $$ declare t text; begin
  foreach t in array array['scans','extracted_fields','image_assets','scan_reviews','customer_complaints','complaint_assets','manufacturer_batches','manufacturer_field_events','inspector_cases'] loop
    execute format('drop trigger if exists ll_dataset_invalidation on public.%I',t);
    execute format('create trigger ll_dataset_invalidation after insert or update or delete on public.%I for each row execute function public.ll_dataset_changed()',t);
  end loop;
end $$;
insert into public.inspector_cases(id) select id from public.customer_complaints on conflict do nothing;

create or replace function public.ll_case_action(p_actor uuid,p_complaint uuid,p_action text,p_note text,p_expected integer,p_request uuid,p_batch uuid default null,p_confirmed boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare current_case public.inspector_cases; previous_action public.inspector_case_actions;
begin
  perform public.ll_require_actor(p_actor,array['inspector']);
  if not exists(select 1 from public.customer_complaints where id=p_complaint) then raise exception 'Complaint not found';end if;
  if p_request is null or p_expected is null or p_expected<0 or length(trim(coalesce(p_note,''))) not between 20 and 2000 or coalesce(p_action,'') not in ('UNDER_INVESTIGATION','CONFIRM_COUNTERFEIT','RECALL_BATCH','RESOLVE','DISMISS') then raise exception 'Invalid case action';end if;
  if p_action in ('CONFIRM_COUNTERFEIT','RECALL_BATCH') and not coalesce(p_confirmed,false) then raise exception 'Confirm source evidence before this decision';end if;
  insert into public.inspector_cases(id) values(p_complaint) on conflict do nothing;
  select * into current_case from public.inspector_cases where id=p_complaint for update;
  select * into previous_action from public.inspector_case_actions where actor_id=p_actor and request_id=p_request;
  if found then
    if previous_action.complaint_id<>p_complaint or previous_action.action<>p_action or previous_action.note<>trim(p_note) or previous_action.batch_id is distinct from p_batch then raise exception 'Request identifier already belongs to another action';end if;
    return to_jsonb(current_case)||jsonb_build_object('replayed',true);
  end if;
  if current_case.version<>p_expected then raise exception 'Case changed on another terminal' using errcode='40001';end if;
  if p_action='RECALL_BATCH' then
    if p_batch is null or not exists(select 1 from public.manufacturer_field_events where complaint_id=p_complaint and batch_id=p_batch) then raise exception 'Choose an exact matched registered batch';end if;
    update public.manufacturer_batches set dispatch_status='RECALLED',updated_at=now() where id=p_batch;
  end if;
  update public.inspector_cases set status=case p_action when 'CONFIRM_COUNTERFEIT' then 'CONFIRMED_COUNTERFEIT' when 'RECALL_BATCH' then 'RECALLED' when 'RESOLVE' then 'RESOLVED' when 'DISMISS' then 'DISMISSED' else 'UNDER_INVESTIGATION' end,
    confirmed_counterfeit=case when p_action='DISMISS' then false when p_action='CONFIRM_COUNTERFEIT' then true else confirmed_counterfeit end,
    note=trim(p_note),version=version+1,updated_by=p_actor,updated_at=now() where id=p_complaint returning * into current_case;
  insert into public.inspector_case_actions(complaint_id,actor_id,request_id,action,note,batch_id,case_version) values(p_complaint,p_actor,p_request,p_action,trim(p_note),p_batch,current_case.version);
  insert into public.audit_events(actor_id,action,target_type,target_id,detail) values(p_actor,'inspector.'||lower(p_action),'complaint',p_complaint,jsonb_build_object('version',current_case.version,'batch_id',p_batch,'note',trim(p_note)));
  return to_jsonb(current_case);
end $$;
revoke all on function public.ll_dataset_changed(),public.ll_case_action(uuid,uuid,text,text,integer,uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.ll_case_action(uuid,uuid,text,text,integer,uuid,uuid,boolean) to service_role;
commit;
