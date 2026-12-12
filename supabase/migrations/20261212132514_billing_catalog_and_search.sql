create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create function billing_private.catalog_text(item jsonb) returns text
language sql immutable set search_path = ''
as $$
  select lower(coalesce(item->>'name', '') || ' ' || coalesce(item->>'sku', '') || ' ' || coalesce(item->>'hsn', '') || ' ' ||
    coalesce(item->>'gstin', '') || ' ' || coalesce(item->>'email', '') || ' ' || coalesce(item->>'phone', '') || ' ' ||
    coalesce(item->>'address', '') || ' ' || coalesce(item->>'shippingAddress', '') || ' ' ||
    coalesce(item->'classifications', '{}'::jsonb)::text)
$$;

create function billing_private.document_text(item jsonb) returns text
language sql immutable set search_path = ''
as $$
  select lower(coalesce(item->>'number', '') || ' ' || coalesce(item->>'reference', '') || ' ' ||
    coalesce(item->>'sourceNumber', '') || ' ' || coalesce(item#>>'{party,name}', '') || ' ' ||
    coalesce(item#>>'{party,gstin}', '') || ' ' || coalesce(item->>'kind', '') || ' ' ||
    coalesce((select string_agg(coalesce(li->>'name', '') || ' ' || coalesce(li->>'sku', '') || ' ' || coalesce(li->>'hsn', '') || ' ' ||
      coalesce(li->'classifications', '{}'::jsonb)::text, ' ' order by ord)
      from jsonb_array_elements(coalesce(item->'lines', '[]'::jsonb)) with ordinality as lines(li, ord)), ''))
$$;

create function billing_private.lookup_match(haystack text, needle text) returns boolean
language sql immutable set search_path = ''
as $$
  select not exists (select 1 from regexp_split_to_table(lower(btrim(coalesce(needle, ''))), '[[:space:]]+') token
    where strpos(haystack, token) = 0)
$$;

create function billing_private.first_lookup_pattern(needle text) returns text
language sql immutable set search_path = ''
as $$
  select '%' || replace(replace(replace(split_part(lower(btrim(coalesce(needle, ''))), ' ', 1),
    chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%'
$$;

do $indexes$
declare
  trigram_schema text;
begin
  select n.nspname into trigram_schema from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
  execute format('create index billing_party_lookup on public.billing_parties using gin (billing_private.catalog_text(data) %I.gin_trgm_ops)', trigram_schema);
  execute format('create index billing_product_lookup on public.billing_products using gin (billing_private.catalog_text(data) %I.gin_trgm_ops)', trigram_schema);
  execute format('create index billing_document_lookup on public.billing_documents using gin (billing_private.document_text(data) %I.gin_trgm_ops)', trigram_schema);
end
$indexes$;
create index billing_document_party_lookup on public.billing_documents (organization_id, (data#>>'{party,id}'), issued_on desc);
create index billing_party_sort on public.billing_parties (organization_id, (data->>'role'), lower(data->>'name'), id);
create index billing_product_sort on public.billing_products (organization_id, lower(data->>'name'), id);

revoke all on function billing_private.catalog_text(jsonb), billing_private.document_text(jsonb),
  billing_private.lookup_match(text, text), billing_private.first_lookup_pattern(text) from public, anon, authenticated;
grant execute on function billing_private.catalog_text(jsonb), billing_private.document_text(jsonb),
  billing_private.lookup_match(text, text), billing_private.first_lookup_pattern(text) to authenticated;

create function public.billing_directory_page(
  p_org uuid, p_type text, p_query text default '', p_offset integer default 0, p_limit integer default 25
) returns jsonb
language sql stable set search_path = ''
as $$
  with matches as materialized (
    select id, data from public.billing_products where organization_id = p_org and p_type = 'products'
      and (p_query = '' or (billing_private.catalog_text(data) like billing_private.first_lookup_pattern(p_query)
        and billing_private.lookup_match(billing_private.catalog_text(data), p_query)))
    union all
    select id, data from public.billing_parties where organization_id = p_org
      and data->>'role' = case p_type when 'customers' then 'customer' when 'suppliers' then 'supplier' end
      and (p_query = '' or (billing_private.catalog_text(data) like billing_private.first_lookup_pattern(p_query)
        and billing_private.lookup_match(billing_private.catalog_text(data), p_query)))
  ), page as (
    select data, lower(data->>'name') as sort_name, id from matches order by sort_name, id
      offset greatest(0, p_offset) limit least(greatest(1, p_limit), 50)
  )
  select jsonb_build_object('total', (select count(*) from matches), 'rows',
    coalesce((select jsonb_agg(data order by sort_name, id) from page), '[]'::jsonb))
$$;

create function public.billing_document_page(
  p_org uuid, p_kinds text[] default null, p_query text default '', p_status text default '',
  p_today date default current_date, p_offset integer default 0, p_limit integer default 25,
  p_target text default null, p_party_id uuid default null, p_before date default null, p_history boolean default false
) returns jsonb
language sql stable set search_path = ''
as $$
  with matches as materialized (
    select d.id, d.data, d.issued_on, d.kind, d.source_id, coalesce(substring(d.number from '[0-9]+$')::bigint, 0) as sequence
    from public.billing_documents d
    left join public.billing_documents source on source.organization_id = d.organization_id and source.id = d.source_id
    left join lateral (
      select bool_or(child.kind in ('invoice', 'sale') and child.status <> 'Void') as converted,
        bool_or(child.kind = 'invoice' and child.status not in ('Draft', 'Void')) as posted_invoice,
        bool_or(child.kind = 'salesReturn' and child.status <> 'Void') as returned
      from public.billing_documents child where child.organization_id = d.organization_id and child.source_id = d.id
    ) links on p_status = 'Converted' or p_target is not null or p_history
    where d.organization_id = p_org and (p_kinds is null or d.kind = any(p_kinds))
      and (p_party_id is null or d.data#>>'{party,id}' = p_party_id::text)
      and (p_before is null or d.issued_on <= p_before)
      and (p_query = '' or (
        (billing_private.document_text(d.data) like billing_private.first_lookup_pattern(p_query) or
          lower(source.number) like billing_private.first_lookup_pattern(p_query))
        and billing_private.lookup_match(billing_private.document_text(d.data) || ' ' || lower(coalesce(source.number, '')), p_query)
      ))
      and (p_status = '' or case p_status
        when 'Overdue' then d.status = 'Unpaid' and nullif(d.data->>'due', '')::date < p_today
        when 'Converted' then coalesce(links.converted, false)
        else d.status = p_status end)
      and (not p_history or (d.status not in ('Draft', 'Void') and (d.kind <> 'sale' or not coalesce(links.posted_invoice, false))))
      and (p_target is null or (
        d.status <> 'Void' and (d.kind = 'quote' or d.status <> 'Draft')
        and case d.kind
          when 'quote' then p_target in ('sale', 'invoice') and not coalesce(links.converted, false)
          when 'sale' then p_target in ('invoice', 'salesReturn') and not coalesce(links.converted, false)
            and (p_target <> 'invoice' or not coalesce(links.returned, false))
          when 'invoice' then p_target in ('salesReturn', 'credit', 'debit')
          when 'purchase' then p_target = 'purchaseReturn'
          else false
        end
      ))
  ), page as (
    select * from matches order by issued_on desc, sequence desc, id
      offset greatest(0, p_offset) limit least(greatest(1, p_limit), 50)
  ), neighbors as (
    select related.id, related.data from page
    cross join lateral (
      select d.id, d.data from public.billing_documents d where d.organization_id = p_org and (d.id = page.source_id or d.source_id = page.id)
      order by (d.id = page.source_id) desc, (d.status <> 'Void' and d.kind in ('invoice', 'sale')) desc,
        (d.status <> 'Void' and d.kind = 'salesReturn') desc, d.issued_on desc, d.id
      limit 6
    ) related
  )
  select jsonb_build_object(
    'total', (select count(*) from matches),
    'rows', coalesce((select jsonb_agg(data order by issued_on desc, sequence desc, id) from page), '[]'::jsonb),
    'related', coalesce((select jsonb_agg(distinct data) from neighbors), '[]'::jsonb)
  )
$$;

create function public.billing_duplicate_purchase(p_org uuid, p_party uuid, p_date date, p_reference text, p_id uuid default null)
returns jsonb language sql stable set search_path = ''
as $$
  select d.data from public.billing_documents d
  where d.organization_id = p_org and d.kind = 'purchase' and d.status <> 'Void' and d.id is distinct from p_id
    and d.data#>>'{party,id}' = p_party::text
    and extract(year from d.issued_on - interval '3 months') = extract(year from p_date - interval '3 months')
    and billing_private.clean_reference(p_reference) <> ''
    and billing_private.clean_reference(d.data->>'reference') = billing_private.clean_reference(p_reference)
  order by d.issued_on, d.id limit 1
$$;

revoke all on function public.billing_directory_page(uuid, text, text, integer, integer),
  public.billing_document_page(uuid, text[], text, text, date, integer, integer, text, uuid, date, boolean),
  public.billing_duplicate_purchase(uuid, uuid, date, text, uuid) from public, anon, authenticated;
grant execute on function public.billing_directory_page(uuid, text, text, integer, integer),
  public.billing_document_page(uuid, text[], text, text, date, integer, integer, text, uuid, date, boolean),
  public.billing_duplicate_purchase(uuid, uuid, date, text, uuid), billing_private.clean_reference(text) to authenticated;

create function billing_private.valid_units(base text, alternatives jsonb) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(length(btrim(base)), 0) between 1 and 25 and case
    when alternatives is null then true
    when jsonb_typeof(alternatives) <> 'array' then false
    else not exists (
      select 1 from jsonb_array_elements(alternatives) u where jsonb_typeof(u) <> 'object'
        or coalesce(length(btrim(u->>'unit')), 0) not between 1 and 25
        or lower(btrim(u->>'unit')) = lower(btrim(base))
        or coalesce(case when jsonb_typeof(u->'factor') = 'number' then (u->>'factor')::numeric between 0.000001 and 999999999 end, false) = false
    ) and jsonb_array_length(alternatives) = (select count(distinct lower(btrim(u->>'unit'))) from jsonb_array_elements(alternatives) u)
  end
$$;
revoke all on function billing_private.valid_units(text, jsonb) from public, anon, authenticated;
grant execute on function billing_private.valid_units(text, jsonb) to authenticated;

alter table public.billing_products add constraint billing_product_units_check
  check (billing_private.valid_units(data->>'unit', data->'alternateUnits'));

alter function public.billing_save_document(uuid, uuid, jsonb, integer, text) set schema billing_private;
alter function billing_private.billing_save_document(uuid, uuid, jsonb, integer, text) rename to save_document_core;
revoke all on function billing_private.save_document_core(uuid, uuid, jsonb, integer, text) from public, anon, authenticated;

create function public.billing_save_document(
  p_org uuid, p_id uuid, p_document jsonb, p_revision integer default null, p_draft_key text default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  previous jsonb;
  saved jsonb;
  source_document jsonb;
  billing_address text;
  shipping_address text;
begin
  if billing_private.member_role(p_org) is null then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select data into previous from public.billing_documents where organization_id = p_org and id = p_id;
  if previous is not null and p_revision is null then
    return billing_private.save_document_core(p_org, p_id, p_document, p_revision, p_draft_key);
  end if;

  if coalesce(length(p_document->>'billingAddress'), 0) > 1000 or coalesce(length(p_document->>'shippingAddress'), 0) > 1000 then
    raise exception 'Keep billing and shipping addresses within 1,000 characters.';
  end if;
  if jsonb_typeof(p_document->'lines') = 'array' and exists (
    select 1 from jsonb_array_elements(p_document->'lines') li where li ? 'baseUnit' and (
      not billing_private.valid_units(li->>'baseUnit', li->'alternateUnits')
      or case when jsonb_typeof(li->'unitFactor') is distinct from 'number' then true
        when li->>'unit' = li->>'baseUnit' then (li->>'unitFactor')::numeric <> 1
        else not exists (
          select 1 from jsonb_array_elements(coalesce(li->'alternateUnits', '[]'::jsonb)) u
          where u->>'unit' = li->>'unit' and u->'factor' = li->'unitFactor'
        ) end
    )
  ) then raise exception 'Choose a valid billing unit and conversion.'; end if;

  saved := billing_private.save_document_core(p_org, p_id, p_document, p_revision, p_draft_key);
  if saved ? 'sourceId' then
    select data into source_document from public.billing_documents where organization_id = p_org and id = (saved->>'sourceId')::uuid;
    saved := saved || jsonb_build_object('sourceNumber', source_document->>'number');
  end if;
  billing_address := coalesce(p_document->>'billingAddress', previous->>'billingAddress', source_document->>'billingAddress', saved#>>'{party,address}', '');
  shipping_address := coalesce(p_document->>'shippingAddress', previous->>'shippingAddress', source_document->>'shippingAddress', saved#>>'{party,shippingAddress}', '');
  saved := saved || jsonb_build_object('billingAddress', btrim(billing_address), 'shippingAddress', btrim(shipping_address));
  update public.billing_documents set data = saved where organization_id = p_org and id = p_id;
  return saved;
end
$$;
revoke all on function public.billing_save_document(uuid, uuid, jsonb, integer, text) from public, anon, authenticated;
grant execute on function public.billing_save_document(uuid, uuid, jsonb, integer, text) to authenticated;
