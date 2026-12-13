-- LOCAL DEVELOPMENT ONLY (supabase db reset). Never runs against the remote project.
-- Lets the worker integration tests log in as carelink_worker on the local stack.
alter role carelink_worker with password 'local-dev-only';
