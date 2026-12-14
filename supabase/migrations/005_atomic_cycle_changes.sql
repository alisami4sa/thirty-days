create or replace function public.replace_active_cycle(
  p_expected_cycle_id uuid,
  p_name text,
  p_start_date date,
  p_challenges jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  active_id uuid;
  new_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(30130, 1);
  select id into active_id from public.challenge_cycles where status = 'active';
  if active_id is distinct from p_expected_cycle_id then
    raise exception 'The active cycle changed. Refresh, then try again.';
  end if;

  update public.challenge_cycles set status = 'archived' where id = active_id;
  insert into public.challenge_cycles (name, start_date, end_date, status)
  values (p_name, p_start_date, p_start_date + 29, 'active')
  returning id into new_id;

  insert into public.challenges
    (cycle_id, title, description, applies_to, metadata, sort_order, enabled)
  select new_id, title, description, applies_to, metadata, sort_order, enabled
  from pg_catalog.jsonb_to_recordset(p_challenges) as challenge(
    title text, description text, applies_to text, metadata jsonb, sort_order int, enabled boolean
  );

  return new_id;
end;
$$;

create or replace function public.reset_active_cycle(p_expected_cycle_id uuid, p_start_date date)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  active_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(30130, 1);
  select id into active_id from public.challenge_cycles where status = 'active';
  if active_id is null or active_id is distinct from p_expected_cycle_id then
    raise exception 'The active cycle changed. Refresh, then try again.';
  end if;

  delete from public.daily_checkins where cycle_id = active_id;
  delete from public.notes;
  update public.challenge_cycles
    set start_date = p_start_date, end_date = p_start_date + 29, name = 'Cycle 1'
    where id = active_id;
end;
$$;
