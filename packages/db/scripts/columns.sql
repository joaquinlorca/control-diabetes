-- Column inventory used by the SQL <-> pydantic contract test (ADR-0003).
select coalesce(json_agg(t order by t.table_schema, t.table_name), '[]'::json)
from (
  select c.table_schema, c.table_name,
         json_agg(json_build_object(
           'name', c.column_name,
           'type', c.udt_name,
           'nullable', c.is_nullable = 'YES',
           'has_default', c.column_default is not null or c.is_identity = 'YES'
         ) order by c.ordinal_position) as columns
  from information_schema.columns c
  join information_schema.tables t2
    on t2.table_schema = c.table_schema and t2.table_name = c.table_name and t2.table_type = 'BASE TABLE'
  where c.table_schema in ('public', 'private')
  group by c.table_schema, c.table_name
) t;
