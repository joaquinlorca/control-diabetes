-- Stage 3 — high-fat/protein flag on meal annotations (ADR-0020).
-- Set by the user or by Claude from the description or photo. NULL means
-- "not stated": packages/analytics then falls back to a keyword list. Fatty
-- meals are analysed over a 6 h post-meal window instead of 3 h.
-- No new table: RLS, grants and policies of meal_annotations already apply
-- (insert/update/delete own rows; covered by tests/08_annotations.sql).

alter table public.meal_annotations
  add column high_fat_protein boolean;

comment on column public.meal_annotations.high_fat_protein is
  'High in fat and/or protein (pizza, fried food, barbecue...). NULL = not stated; analytics falls back to keywords. Informative only.';
