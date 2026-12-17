-- Stage 4 — reminder preference (ADR-0024): how often the person changes the
-- infusion set (cannula), so get_highlights can say when the next change is
-- due. NULL means "not known yet": the MCP asks the person and stores it with
-- set_reminder_preferences. A preference in this service only: it never
-- touches the pump or CareLink and is not medical advice.
-- RLS: the existing profiles_update_own policy already limits updates to the
-- caller's own row; this only widens the column-level grant.

alter table public.profiles
  add column infusion_set_change_days smallint
  check (infusion_set_change_days between 1 and 7);

comment on column public.profiles.infusion_set_change_days is
  'Days between infusion set changes, as told by the person (ADR-0024). NULL = unknown. Reminder preference only; never sent to the pump.';

grant update (infusion_set_change_days) on public.profiles to authenticated;
