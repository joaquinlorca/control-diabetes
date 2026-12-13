-- Stage 1 — pg_cron jobs (ADR-0002, ADR-0004, ADR-0009).
-- Jobs run as the migration owner (postgres).

select cron.schedule('sync-trigger', '*/5 * * * *', $$select private.trigger_sync()$$);
select cron.schedule('retention', '17 4 * * *', $$select private.run_retention()$$);
-- pg_cron's own run log grows every 5 minutes; keep 7 days.
select cron.schedule(
  'cron-history-cleanup', '23 4 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$
);
