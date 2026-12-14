begin;

do $$
declare
  old_id uuid;
  new_id uuid;
  old_challenge_id uuid;
  new_challenge_id uuid;
  ali_id constant uuid := 'a1111111-1111-1111-1111-111111111111';
  hajar_id constant uuid := 'b2222222-2222-2222-2222-222222222222';
  new_challenges constant jsonb := '[{"title":"Read","description":"","applies_to":"both","metadata":{},"sort_order":1,"enabled":true}]';
begin
  select id into strict old_id from public.challenge_cycles where status = 'active';
  select id into strict old_challenge_id from public.challenges where cycle_id = old_id and title = 'No Sugar';
  insert into public.daily_checkins (cycle_id, challenge_id, user_id, date, status)
    values (old_id, old_challenge_id, ali_id, current_date, 'completed');

  begin
    perform public.replace_active_cycle(old_id, 'Invalid cycle', '2026-10-31', '[{}]');
    raise exception 'Expected invalid challenges to be rejected';
  exception when not_null_violation then
    null;
  end;
  if (select status from public.challenge_cycles where id = old_id) <> 'active' then
    raise exception 'A rejected cycle must not archive the active cycle';
  end if;

  new_id := public.replace_active_cycle(old_id, 'Next', '2026-10-31', new_challenges);
  if (select end_date from public.challenge_cycles where id = new_id) <> '2026-11-29'::date then
    raise exception 'The new cycle must have 30 inclusive days';
  end if;
  if (select status from public.challenge_cycles where id = old_id) <> 'archived' then
    raise exception 'The previous cycle was not archived';
  end if;
  select id into strict new_challenge_id from public.challenges where cycle_id = new_id and title = 'Read';

  begin
    perform public.reset_active_cycle(old_id, '2026-11-01');
    raise exception 'Expected stale cycle ID to be rejected';
  exception when raise_exception then
    if sqlerrm <> 'The active cycle changed. Refresh, then try again.' then
      raise;
    end if;
  end;
  insert into public.daily_checkins (cycle_id, challenge_id, user_id, date, status)
    values (new_id, new_challenge_id, ali_id, '2026-10-31', 'completed');
  insert into public.notes (from_user_id, to_user_id, body)
    values (ali_id, hajar_id, 'Well done');
  perform public.reset_active_cycle(new_id, '2026-11-01');

  if exists (select 1 from public.daily_checkins where cycle_id = new_id)
      or exists (select 1 from public.notes)
      or not exists (select 1 from public.daily_checkins where cycle_id = old_id)
      or not exists (select 1 from public.challenges where id = new_challenge_id)
      or not exists (select 1 from public.challenge_cycles
          where id = new_id and status = 'active' and start_date = '2026-11-01' and end_date = '2026-11-30') then
    raise exception 'Reset did not preserve archived check-ins and challenges or did not clear active check-ins and notes';
  end if;
end;
$$;

rollback;
