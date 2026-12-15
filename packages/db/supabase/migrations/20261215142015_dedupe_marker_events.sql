-- One-off cleanup: CareLink marker timestamps drift by 1-2 s between payloads,
-- so the same insulin / meal / device event was stored once per sync with a
-- slightly different ts (the primary key includes ts). The worker now matches
-- events within ±30 s (MARKER_TS_TOLERANCE_S in apps/worker/worker/models.py).
--
-- Within each cluster of rows with the same key except ts and less than 30 s
-- apart, keep the most recent row (freshest values) and delete the others.
-- Real events of the same kind are never this close (5-min basal cadence).

delete from public.insulin_events a
 using public.insulin_events b
 where b.user_id = a.user_id and b.kind = a.kind
   and b.ts > a.ts and b.ts - a.ts <= interval '30 seconds';

delete from public.meal_markers a
 using public.meal_markers b
 where b.user_id = a.user_id
   and b.ts > a.ts and b.ts - a.ts <= interval '30 seconds';

delete from public.device_events a
 using public.device_events b
 where b.user_id = a.user_id and b.kind = a.kind
   and b.ts > a.ts and b.ts - a.ts <= interval '30 seconds';
