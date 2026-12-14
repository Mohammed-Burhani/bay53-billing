create function billing_private.is_billing_unit(unit text) returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(unit in (
    'pcs', 'kg', 'g', 'mg', 't', 'l', 'ml', 'm', 'cm', 'mm', 'ft', 'in', 'sq m', 'sq ft', 'cu m',
    'box', 'pack', 'bag', 'bottle', 'can', 'carton', 'case', 'bundle', 'bunch', 'tray',
    'dozen', 'set', 'pair', 'roll', 'sheet', 'pallet', 'hour', 'day', 'job', 'service'
  ), false)
$$;

create function billing_private.billing_unit_key(unit text) returns text
language sql immutable set search_path = ''
as $$
  select case lower(btrim(unit))
    when 'pc' then 'pcs' when 'piece' then 'pcs' when 'pieces' then 'pcs' when 'nos' then 'pcs'
    when 'kgs' then 'kg' when 'kilogram' then 'kg' when 'kilograms' then 'kg' when 'grams' then 'g'
    when 'litre' then 'l' when 'litres' then 'l' when 'liter' then 'l' when 'liters' then 'l'
    when 'boxes' then 'box' when 'packs' then 'pack' when 'bottles' then 'bottle' when 'bags' then 'bag'
    else lower(btrim(unit))
  end
$$;
revoke all on function billing_private.is_billing_unit(text), billing_private.billing_unit_key(text) from public, anon, authenticated;

create function billing_private.check_catalog_units() returns trigger
language plpgsql set search_path = ''
as $$
declare
  previous jsonb := case when tg_op = 'UPDATE' then old.data else '{}'::jsonb end;
  alternatives jsonb := coalesce(new.data->'alternateUnits', '[]'::jsonb);
  base text := new.data->>'unit';
begin
  if tg_op = 'UPDATE' and (previous->>'unit') is not distinct from base
    and (previous->'alternateUnits') is not distinct from (new.data->'alternateUnits') then return new; end if;

  if not billing_private.valid_units(base, new.data->'alternateUnits')
    or (base is distinct from previous->>'unit' and not billing_private.is_billing_unit(base)) then
    raise exception 'Choose a stock unit and enter a valid amount for each billing unit.';
  end if;
  if exists (
    select from jsonb_array_elements(alternatives) entry
    where not billing_private.is_billing_unit(entry->>'unit') and not exists (
      select from jsonb_array_elements(coalesce(previous->'alternateUnits', '[]'::jsonb)) saved
      where saved->>'unit' = entry->>'unit'
    )
  ) then raise exception 'Choose new billing units from the unit list.'; end if;
  if exists (
    select from jsonb_array_elements(alternatives) entry
    where billing_private.billing_unit_key(entry->>'unit') = billing_private.billing_unit_key(base)
  ) or jsonb_array_length(alternatives) <> (
    select count(distinct billing_private.billing_unit_key(entry->>'unit')) from jsonb_array_elements(alternatives) entry
  ) then raise exception 'Use each unit only once per product.'; end if;
  return new;
end
$$;
-- Catalog rows can be written by authenticated members, but only the trigger executes this check.
alter function billing_private.check_catalog_units() security definer;
revoke all on function billing_private.check_catalog_units() from public, anon, authenticated;
-- Run after conflict resolution so an upsert of an existing legacy unit is treated as an update.
create trigger billing_check_catalog_units after insert or update of data on public.billing_products
  for each row execute function billing_private.check_catalog_units();

create function public.billing_create_stock_product(p_org uuid, p_id uuid, p_product jsonb, p_opening_quantity numeric)
returns void language plpgsql security definer set search_path = '' set lock_timeout = '4s'
as $$
declare
  previous jsonb;
begin
  if billing_private.member_role(p_org) is null then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select data into previous from public.billing_products where organization_id = p_org and id = p_id;
  if found then
    if previous = p_product and exists (
      select from public.billing_stock_changes where organization_id = p_org and product_id = p_id and count_id = p_id
        and balance = p_opening_quantity
    ) then return; end if;
    raise exception 'This item was already created. Find it in Products before adding it again.';
  end if;
  insert into public.billing_products(organization_id, id, data) values (p_org, p_id, p_product);
  perform public.billing_count_stock(p_org, p_id, p_opening_quantity, 0, p_id, 'Opening count');
end
$$;
revoke all on function public.billing_create_stock_product(uuid, uuid, jsonb, numeric) from public, anon, authenticated;
grant execute on function public.billing_create_stock_product(uuid, uuid, jsonb, numeric) to authenticated;

alter function public.billing_save_document(uuid, uuid, jsonb, integer, text) set schema billing_private;
alter function billing_private.billing_save_document(uuid, uuid, jsonb, integer, text) rename to save_document_with_stock;
revoke all on function billing_private.save_document_with_stock(uuid, uuid, jsonb, integer, text) from public, anon, authenticated;

create function public.billing_save_document(p_org uuid, p_id uuid, p_document jsonb, p_revision integer default null, p_draft_key text default null)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '4s'
as $$
declare
  previous jsonb;
  source_document jsonb;
  invalid_item text;
  invalid_is_custom boolean;
begin
  if billing_private.member_role(p_org) is null then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select data into previous from public.billing_documents where organization_id = p_org and id = p_id;
  -- An earlier revision can be a retry. Let the existing receipt check resolve it without rechecking today's catalog.
  if previous is not null and p_revision is distinct from (previous->>'revision')::integer then
    return billing_private.save_document_with_stock(p_org, p_id, p_document, p_revision, p_draft_key);
  end if;

  if jsonb_typeof(p_document->'lines') = 'array' then
    select data into source_document from public.billing_documents
      where organization_id = p_org and id = nullif(p_document->>'sourceId', '')::uuid;
    select coalesce(line->>'name', 'this item'), nullif(line->>'productId', '') is null
      into invalid_item, invalid_is_custom
    from jsonb_array_elements(p_document->'lines') line
    left join public.billing_products product on product.organization_id = p_org and product.id::text = line->>'productId'
    where not exists (
      select from (
        select saved from jsonb_array_elements(previous->'lines') saved where saved->>'id' = line->>'id'
        union all
        select saved from jsonb_array_elements(source_document->'lines') saved where saved->>'id' = line->>'sourceLineId'
      ) snapshots
      where coalesce(saved->>'productId', '') = coalesce(line->>'productId', '')
        and saved->>'unit' is not distinct from line->>'unit'
        and saved->>'baseUnit' is not distinct from line->>'baseUnit'
        and saved->'unitFactor' is not distinct from line->'unitFactor'
    ) and case when nullif(line->>'productId', '') is null then
      not billing_private.is_billing_unit(line->>'unit')
    else
      product.id is null or coalesce(line->>'baseUnit', line->>'unit') is distinct from product.data->>'unit'
        or not coalesce(case
          when line->>'unit' = product.data->>'unit' then coalesce(line->'unitFactor', '1'::jsonb) = '1'::jsonb
          else exists (
            select from jsonb_array_elements(coalesce(product.data->'alternateUnits', '[]'::jsonb)) entry
            where entry->>'unit' = line->>'unit' and entry->'factor' = line->'unitFactor'
          )
        end, false)
    end
    limit 1;

    if invalid_item is not null then
      if invalid_is_custom then raise exception 'Choose a unit from the list for %.', invalid_item; end if;
      raise exception 'The billing unit or conversion for % does not match the product. Remove that line and add the product again.', invalid_item;
    end if;
  end if;
  return billing_private.save_document_with_stock(p_org, p_id, p_document, p_revision, p_draft_key);
end
$$;
revoke all on function public.billing_save_document(uuid, uuid, jsonb, integer, text) from public, anon, authenticated;
grant execute on function public.billing_save_document(uuid, uuid, jsonb, integer, text) to authenticated;
