begin;
create or replace function public.ll_amend_rule(p_actor uuid,p_rule text,p_patch jsonb,p_expected text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare previous public.compliance_rulesets; result jsonb;
begin
  perform public.ll_require_actor(p_actor,array['inspector']);
  select * into previous from public.compliance_rulesets where id=p_rule for update;
  if not found then raise exception 'Rule not found';end if;
  if p_expected is not null and previous.version<>p_expected then raise exception 'Rule changed on another terminal' using errcode='40001';end if;
  if p_patch ? 'description' and length(trim(coalesce(p_patch->>'description',''))) not between 1 and 4000 then raise exception 'Invalid review guidance';end if;
  if p_patch ? 'status' and p_patch->>'status' not in ('active','draft','deprecated') then raise exception 'Invalid rule status';end if;
  update public.compliance_rulesets set description=coalesce(p_patch->>'description',description),status=coalesce(p_patch->>'status',status),
    version=gen_random_uuid()::text,last_modified_by=p_actor::text,updated_at=now() where id=p_rule;
  select to_jsonb(r) into result from public.compliance_rulesets r where id=p_rule;
  insert into public.audit_events(actor_id,action,target_type,detail) values(p_actor,'rule.amended','ruleset',jsonb_build_object('rule_id',p_rule,'previous',to_jsonb(previous),'next',result));
  return result;
end $$;
revoke all on function public.ll_amend_rule(uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.ll_amend_rule(uuid,text,jsonb,text) to service_role;
commit;
