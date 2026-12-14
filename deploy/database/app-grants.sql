-- What the site's account, re0_app, may do in a database that already holds
-- data (docs/self-hosting.md): read and write rows, and use sequences, in
-- public, except that it only reads and adds rows of admin_audit; read the old console's accounts in legacy_main, if that schema is
-- there. It creates, changes and drops nothing else, and owns nothing.
--
-- Safe to run again, at any time: every statement only grants, except that
-- re0_app's rights to change or remove admin_audit rows are taken away. Run it as the
-- superuser (or as the owner of every table), in the site's database:
--
--   psql -v ON_ERROR_STOP=1 -d <database> -f deploy/database/app-grants.sql
--
-- Both accounts must exist. Tables that migrations add later are covered by
-- the default privileges at the end, which belong to re0_owner: migrations
-- must run as re0_owner for them to apply.

do $grants$
begin
  if not exists (select 1 from pg_roles where rolname = 're0_app') then
    raise exception 'role re0_app does not exist';
  end if;
  if not exists (select 1 from pg_roles where rolname = 're0_owner') then
    raise exception 'role re0_owner does not exist';
  end if;

  execute format('grant connect on database %I to re0_app', current_database());
  grant usage on schema public to re0_app;
  grant select, insert, update, delete on all tables in schema public to re0_app;
  grant usage, select on all sequences in schema public to re0_app;
  -- The console's audit log only grows: re0_app adds rows, and never changes or removes them
  -- (migration 0116).
  if to_regclass('public.admin_audit') is not null then
    revoke update, delete, truncate on table public.admin_audit from re0_app;
  end if;

  if to_regnamespace('legacy_main') is not null then
    grant usage on schema legacy_main to re0_app;
    grant select on all tables in schema legacy_main to re0_app;
  end if;
end
$grants$;

alter default privileges for role re0_owner in schema public grant select, insert, update, delete on tables to re0_app;
alter default privileges for role re0_owner in schema public grant usage, select on sequences to re0_app;

-- What re0_app may do, for whoever ran this to read. Postgres may test the
-- conditions of a WHERE in any order, and has_sequence_privilege fails on
-- anything that isn't a sequence (a TOAST table, say), so each privilege
-- check sits in a CASE that only reaches it for the right kind of relation,
-- and system schemas are left out.
select
  (select count(*) from pg_tables t where t.schemaname = 'public') as public_tables,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and n.nspname not in ('pg_toast', 'pg_catalog', 'information_schema')
      and case when c.relkind in ('r', 'p')
               then not (has_table_privilege('re0_app', c.oid, 'select') and has_table_privilege('re0_app', c.oid, 'insert')
                         and (c.relname = 'admin_audit'
                              or (has_table_privilege('re0_app', c.oid, 'update') and has_table_privilege('re0_app', c.oid, 'delete'))))
               else false end) as public_tables_without_rights,
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and n.nspname not in ('pg_toast', 'pg_catalog', 'information_schema')
      and case when c.relkind = 'S' then not has_sequence_privilege('re0_app', c.oid, 'usage') else false end) as sequences_without_rights;
