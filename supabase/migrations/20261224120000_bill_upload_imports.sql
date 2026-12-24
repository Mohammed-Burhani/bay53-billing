-- Uploads use the same numbering, snapshot, payment and stock transaction as ordinary bills.
create table billing_private.bill_imports (
  organization_id uuid not null,
  document_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  fingerprint bytea not null,
  saved jsonb not null,
  primary key (organization_id, document_id),
  foreign key (organization_id, document_id) references public.billing_documents(organization_id, id) on delete cascade
);
revoke all on billing_private.bill_imports from public, anon, authenticated;

create function billing_private.bill_match_key(value text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(lower(coalesce(value, '')), '[^[:alnum:]]', '', 'g')
$$;

create index billing_party_import_name on public.billing_parties
  (organization_id, billing_private.bill_match_key(data->>'name'));
create index billing_party_import_gstin on public.billing_parties
  (organization_id, billing_private.bill_match_key(data->>'gstin'));
create index billing_product_import_name on public.billing_products
  (organization_id, billing_private.bill_match_key(data->>'name'));
create index billing_product_import_sku on public.billing_products
  (organization_id, billing_private.bill_match_key(data->>'sku'));
create index billing_document_import_reference on public.billing_documents
  (organization_id, kind, (extract(year from issued_on - interval '3 months')), billing_private.clean_reference(data->>'reference'))
  where status <> 'Void';

create function public.billing_bill_candidates(p_org uuid, p_role text, p_party_name text, p_gstin text, p_lines jsonb)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'parties', coalesce((
      select jsonb_agg(p.data) from (
        select data from public.billing_parties
        where organization_id = p_org and data->>'role' = p_role and (
          (billing_private.bill_match_key(p_gstin) <> '' and
            billing_private.bill_match_key(data->>'gstin') = billing_private.bill_match_key(p_gstin)) or
          (billing_private.bill_match_key(p_party_name) <> '' and
            billing_private.bill_match_key(data->>'name') = billing_private.bill_match_key(p_party_name)))
        order by id limit 31
      ) p
    ), '[]'::jsonb),
    'products', coalesce((
      select jsonb_agg(matches.rows order by position)
      from jsonb_array_elements(p_lines) with ordinality as lines(line, position)
      cross join lateral (
        select coalesce(jsonb_agg(p.data), '[]'::jsonb) rows from (
          select data from public.billing_products where organization_id = p_org and (
            (billing_private.bill_match_key(line->>'sku') <> '' and
              billing_private.bill_match_key(data->>'sku') = billing_private.bill_match_key(line->>'sku')) or
            (billing_private.bill_match_key(line->>'name') <> '' and
              billing_private.bill_match_key(data->>'name') = billing_private.bill_match_key(line->>'name')))
          order by id limit 31
        ) p
      ) matches
    ), '[]'::jsonb)
  )
$$;
revoke all on function public.billing_bill_candidates(uuid, text, text, text, jsonb) from public, anon;
grant execute on function public.billing_bill_candidates(uuid, text, text, text, jsonb) to authenticated;
grant execute on function billing_private.bill_match_key(text) to authenticated;

create function public.billing_bill_import_duplicate(
  p_org uuid, p_kind text, p_party uuid, p_date date, p_reference text, p_id uuid
) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id', d.id, 'number', d.number, 'kind', d.kind)
  from public.billing_documents d
  where d.organization_id = p_org and d.kind = p_kind and d.id is distinct from p_id
    and d.status <> 'Void' and (p_kind <> 'purchase' or d.data#>>'{party,id}' = p_party::text)
    and extract(year from d.issued_on - interval '3 months') = extract(year from p_date - interval '3 months')
    and billing_private.clean_reference(p_reference) <> ''
    and billing_private.clean_reference(d.data->>'reference') = billing_private.clean_reference(p_reference)
  order by d.id limit 1
$$;
revoke all on function public.billing_bill_import_duplicate(uuid, text, uuid, date, text, uuid) from public, anon;
grant execute on function public.billing_bill_import_duplicate(uuid, text, uuid, date, text, uuid) to authenticated;

-- Preserve imported adjustments on subsequent ordinary saves, including payments and voids.
alter function billing_private.save_document_snapshot(uuid, uuid, jsonb, integer, text) rename to save_document_payment_snapshot;
create function billing_private.save_document_snapshot(
  p_org uuid, p_id uuid, p_document jsonb, p_revision integer default null, p_draft_key text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  previous jsonb;
  saved jsonb;
  details jsonb;
begin
  if billing_private.member_role(p_org) is null then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select data into previous from public.billing_documents where organization_id = p_org and id = p_id;
  if previous ? 'billImport' and previous->>'reference' is distinct from btrim(p_document->>'reference') then
    raise exception 'Keep the printed reference on this imported document.';
  end if;
  if p_document->>'kind' <> 'purchase' and p_document->>'status' <> 'Void'
    and billing_private.clean_reference(p_document->>'reference') <> '' and exists (
      select from public.billing_documents d where d.organization_id = p_org and d.id <> p_id
        and d.kind = p_document->>'kind' and d.status <> 'Void' and d.data ? 'billImport'
        and extract(year from d.issued_on - interval '3 months') = extract(year from (p_document->>'date')::date - interval '3 months')
        and billing_private.clean_reference(d.data->>'reference') = billing_private.clean_reference(p_document->>'reference')
    ) then raise exception 'This printed reference was already recorded this financial year.' using errcode = '23505'; end if;
  saved := billing_private.save_document_payment_snapshot(p_org, p_id, p_document, p_revision, p_draft_key);
  details := previous->'billImport';
  if details is null and previous is null and saved->>'kind' in ('sale', 'invoice') and p_document ? 'billImport' then
    select data->'billImport' into details from public.billing_documents
      where organization_id = p_org and id::text = saved->>'sourceId' and kind in ('quote', 'sale');
    if details is distinct from p_document->'billImport' then raise exception 'The source bill charges changed. Review it again.'; end if;
  end if;
  if details is not null then
    saved := saved || jsonb_build_object('billImport', details);
    update public.billing_documents set data = saved where organization_id = p_org and id = p_id;
  end if;
  return saved;
end
$$;
revoke all on function billing_private.save_document_snapshot(uuid, uuid, jsonb, integer, text) from public, anon, authenticated;

create function billing_private.bill_import_totals(p_doc jsonb, p_import jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  with entries as (
    select (line->>'quantity')::numeric * (line->>'price')::numeric *
      (1 - (line->>'discount')::numeric / 100) amount, (line->>'gst')::numeric gst
    from jsonb_array_elements(p_doc->'lines') line
    union all
    select (charge->>'amount')::numeric, (charge->>'gst')::numeric
    from jsonb_array_elements(p_import->'charges') charge
  ), amounts as (
    select round(amount * 100) gross, gst from entries
  ), taxable_amounts as (
    select gross, gst,
      case when p_doc->>'taxMode' = 'inclusive' then round(gross / (1 + gst / 100)) else gross end taxable
    from amounts
  ), taxes as (
    select taxable,
      case when p_doc->>'taxMode' = 'inclusive' then gross - taxable else round(taxable * gst / 100) end tax
    from taxable_amounts
  ), split as (
    select taxable, tax, ceil(tax / 2) central,
      (case when p_doc->>'kind' in ('purchase', 'purchaseReturn') then p_doc#>>'{party,state}' else p_doc#>>'{company,state}' end)
        = p_doc->>'place' local,
      p_doc->>'place' in ('04', '26', '31', '35', '38') territory
    from taxes
  )
  select jsonb_build_object(
    'taxable', sum(taxable) / 100,
    'cgst', sum(case when local then central else 0 end) / 100,
    'sgst', sum(case when local and not territory then tax - central else 0 end) / 100,
    'utgst', sum(case when local and territory then tax - central else 0 end) / 100,
    'igst', sum(case when not local then tax else 0 end) / 100,
    'total', sum(taxable + tax) / 100 + (p_import->>'roundOff')::numeric
  ) from split
$$;
revoke all on function billing_private.bill_import_totals(jsonb, jsonb) from public, anon, authenticated;

create function public.billing_bill_import_receipt(p_org uuid, p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select saved from billing_private.bill_imports
  where organization_id = p_org and document_id = p_id and user_id = auth.uid()
    and billing_private.member_role(p_org) is not null
$$;
revoke all on function public.billing_bill_import_receipt(uuid, uuid) from public, anon;
grant execute on function public.billing_bill_import_receipt(uuid, uuid) to authenticated;

create function public.billing_import_bill(p_org uuid, p_id uuid, p_user uuid, p_request jsonb, p_approval jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '4s' as $$
declare
  previous billing_private.bill_imports%rowtype;
  bill jsonb := p_request->'doc';
  adjustments jsonb := bill->'billImport';
  proposed_party jsonb := p_request->'newParty';
  proposed jsonb;
  current_party jsonb;
  current_product jsonb;
  source jsonb;
  saved jsonb;
  referenced jsonb;
  calculated jsonb;
  matches uuid[];
  target_id uuid;
  candidate_id uuid;
  current_lines jsonb;
  value_pair record;
  kind text := bill->>'kind';
  printed jsonb := p_request->'printed';
  fingerprint bytea := sha256(convert_to(p_request::text, 'UTF8'));
begin
  if p_user is distinct from auth.uid() or billing_private.member_role(p_org) is null then
    raise exception 'The active billing account or workspace changed.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select * into previous from billing_private.bill_imports where organization_id = p_org and document_id = p_id;
  if found then
    if previous.fingerprint is distinct from fingerprint or previous.user_id is distinct from p_user then
      raise exception 'This upload is already linked to a different saved document.' using errcode = '40001';
    end if;
    return previous.saved;
  end if;

  if bill->>'id' is distinct from p_id::text or bill->>'revision' is not null
    or coalesce(bill->>'status', '') in ('Draft', 'Void', '')
    or billing_private.clean_reference(bill->>'reference') = ''
    or jsonb_typeof(bill->'lines') is distinct from 'array'
    or jsonb_array_length(bill->'lines') not between 1 and 500
    or jsonb_typeof(adjustments) is distinct from 'object'
    or jsonb_typeof(adjustments->'charges') is distinct from 'array'
    or jsonb_array_length(adjustments->'charges') > 30
    or jsonb_typeof(adjustments->'roundOff') is distinct from 'number'
    or abs((adjustments->>'roundOff')::numeric) > 999999999
    or round((adjustments->>'roundOff')::numeric, 2) <> (adjustments->>'roundOff')::numeric
    or length(coalesce(adjustments->>'order', '')) > 120
    or jsonb_typeof(printed->'total') is distinct from 'number'
    or (printed->>'total')::numeric < 0
    or (kind <> 'invoice' and bill->>'status' = 'Paid')
  then raise exception 'Review the bill number, lines, charges, payment and printed total.'; end if;

  if exists (select from jsonb_array_elements(adjustments->'charges') c where
    coalesce(length(btrim(c->>'name')), 0) not between 1 and 120 or length(coalesce(c->>'hsn', '')) > 16
    or jsonb_typeof(c->'amount') is distinct from 'number' or (c->>'amount')::numeric not between 0 and 999999999
    or round((c->>'amount')::numeric, 2) <> (c->>'amount')::numeric
    or jsonb_typeof(c->'gst') is distinct from 'number' or (c->>'gst')::numeric not between 0 and 100)
  then raise exception 'One or more charges are invalid.'; end if;

  if bill ? 'sourceId' then
    select data into source from public.billing_documents where organization_id = p_org and id::text = bill->>'sourceId';
    if source is null or (p_request->>'sourceRevision')::integer is distinct from (source->>'revision')::integer
      or bill#>>'{party,id}' is distinct from source#>>'{party,id}'
      or exists (
        select from jsonb_array_elements(bill->'lines') item
        where not exists (select from jsonb_array_elements(source->'lines') original where original->>'id' = item->>'sourceLineId')
      ) then raise exception 'The linked document or its lines changed. Review the source again.'; end if;
  elsif kind in ('salesReturn', 'purchaseReturn', 'credit', 'debit') then
    raise exception 'Select the original document and map the bill lines.';
  end if;

  if proposed_party is not null and proposed_party <> 'null'::jsonb then
    if source is not null or bill->'party' is distinct from proposed_party then
      raise exception 'Review the approved new party.';
    end if;
    select array_agg(p.id) into matches from public.billing_parties p
    where p.organization_id = p_org and p.data->>'role' = proposed_party->>'role'
      and p.data->>'state' = proposed_party->>'state'
      and billing_private.bill_match_key(p.data->>'gstin') = billing_private.bill_match_key(proposed_party->>'gstin')
      and billing_private.bill_match_key(p.data->>'address') = billing_private.bill_match_key(proposed_party->>'address')
      and billing_private.bill_match_key(p.data->>'name') = billing_private.bill_match_key(proposed_party->>'name');
    if cardinality(matches) > 1 then raise exception 'More than one party matches. Select the correct directory record.'; end if;
    if cardinality(matches) = 1 then
      target_id := matches[1];
      select data into current_party from public.billing_parties where organization_id = p_org and id = target_id;
    else
      target_id := (proposed_party->>'id')::uuid;
      insert into public.billing_parties(organization_id, id, data) values (p_org, target_id, proposed_party);
      current_party := proposed_party;
    end if;
    bill := jsonb_set(bill, '{party}', current_party);
  elsif source is null then
    select data into current_party from public.billing_parties where organization_id = p_org and id::text = bill#>>'{party,id}';
    if current_party is distinct from bill->'party' then raise exception 'The selected party changed. Review the directory match again.'; end if;
  end if;

  referenced := public.billing_bill_import_duplicate(p_org, kind, (bill#>>'{party,id}')::uuid,
    (bill->>'date')::date, bill->>'reference', p_id);
  if referenced is not null then
    raise exception 'This printed reference was already recorded this financial year.'
      using errcode = '23505', detail = referenced::text, hint = 'bay53_import_duplicate';
  end if;

  for proposed in select value from jsonb_array_elements(p_request->'expectedProducts') loop
    select data into current_product from public.billing_products where organization_id = p_org and id::text = proposed->>'id';
    if current_product is distinct from proposed then
      raise exception 'A selected product changed. Review its directory match again.';
    end if;
  end loop;

  current_lines := bill->'lines';
  for proposed in select value from jsonb_array_elements(p_request->'newProducts') loop
    candidate_id := (proposed->>'id')::uuid;
    if not exists (select from jsonb_array_elements(bill->'lines') item where item->>'productId' = candidate_id::text)
      then raise exception 'Only approved products used on the bill can be added.'; end if;

    select array_agg(p.id) into matches from public.billing_products p where p.organization_id = p_org and (
      (billing_private.bill_match_key(proposed->>'sku') <> '' and
        billing_private.bill_match_key(p.data->>'sku') = billing_private.bill_match_key(proposed->>'sku'))
      or (billing_private.bill_match_key(proposed->>'sku') = '' and billing_private.bill_match_key(p.data->>'sku') = ''
        and billing_private.bill_match_key(p.data->>'name') = billing_private.bill_match_key(proposed->>'name')
        and billing_private.bill_match_key(p.data->>'hsn') = billing_private.bill_match_key(proposed->>'hsn')
        and coalesce(p.data->'classifications', '{}'::jsonb) = coalesce(proposed->'classifications', '{}'::jsonb))
    );
    if cardinality(matches) > 1 then raise exception 'More than one product matches. Select a directory record.'; end if;
    if cardinality(matches) = 1 then
      target_id := matches[1];
      select data into current_product from public.billing_products where organization_id = p_org and id = target_id;
      if billing_private.bill_match_key(current_product->>'name') is distinct from billing_private.bill_match_key(proposed->>'name')
        or billing_private.bill_match_key(current_product->>'hsn') is distinct from billing_private.bill_match_key(proposed->>'hsn')
        or current_product->'price' is distinct from proposed->'price'
        or current_product->'gst' is distinct from proposed->'gst'
        or current_product->>'unit' is distinct from proposed->>'unit'
        or coalesce(current_product->'alternateUnits', '[]'::jsonb) is distinct from coalesce(proposed->'alternateUnits', '[]'::jsonb)
        or coalesce(current_product->'classifications', '{}'::jsonb) is distinct from coalesce(proposed->'classifications', '{}'::jsonb)
      then raise exception 'A proposed product conflicts with a directory record. Review the SKU, tax, unit and price.'; end if;
      select jsonb_agg(case when line->>'productId' = candidate_id::text then
        line || jsonb_build_object('productId', target_id, 'sku', current_product->>'sku')
        else line end order by position)
      into current_lines from jsonb_array_elements(current_lines) with ordinality as entries(line, position);
    else
      insert into public.billing_products(organization_id, id, data) values (p_org, candidate_id, proposed);
    end if;
  end loop;

  if exists (select from jsonb_array_elements(bill->'lines') item where nullif(item->>'productId', '') is not null
    and source is null
    and not exists (select from jsonb_array_elements(p_request->'expectedProducts') p where p->>'id' = item->>'productId')
    and not exists (select from jsonb_array_elements(p_request->'newProducts') p where p->>'id' = item->>'productId'))
  then raise exception 'Review every selected catalog item.'; end if;

  bill := (bill - 'billImport') || jsonb_build_object('lines', current_lines);
  if p_approval is not null then bill := bill || jsonb_build_object('stockShortageApproval', p_approval); end if;
  saved := public.billing_save_document(p_org, p_id, bill);
  calculated := billing_private.bill_import_totals(saved, adjustments);
  for value_pair in select * from jsonb_each(printed) loop
    if value_pair.key not in ('total', 'taxable', 'cgst', 'sgst', 'utgst', 'igst')
      or jsonb_typeof(value_pair.value) is distinct from 'number'
      or calculated->value_pair.key is distinct from value_pair.value then
      raise exception 'The saved calculation differs from the printed amounts. Review the tax, charges and round-off.';
    end if;
  end loop;
  saved := saved || jsonb_build_object('billImport', adjustments);
  update public.billing_documents set data = saved where organization_id = p_org and id = p_id;
  insert into billing_private.bill_imports values (p_org, p_id, p_user, fingerprint, saved);
  return saved;
end
$$;
revoke all on function public.billing_import_bill(uuid, uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.billing_import_bill(uuid, uuid, uuid, jsonb, jsonb) to authenticated;

-- Keep the printed reference and PO searchable without changing the official number.
create or replace function billing_private.document_text(item jsonb) returns text
language sql immutable set search_path = '' as $$
  select lower(coalesce(item->>'number', '') || ' ' || coalesce(item->>'reference', '') || ' ' ||
    coalesce(item#>>'{billImport,order}', '') || ' ' || coalesce(item->>'sourceNumber', '') || ' ' ||
    coalesce(item#>>'{party,name}', '') || ' ' || coalesce(item#>>'{party,gstin}', '') || ' ' ||
    coalesce(item->>'kind', '') || ' ' ||
    coalesce((select string_agg(coalesce(li->>'name', '') || ' ' || coalesce(li->>'sku', '') || ' ' ||
      coalesce(li->>'hsn', '') || ' ' || coalesce(li->'classifications', '{}'::jsonb)::text, ' ' order by ord)
      from jsonb_array_elements(coalesce(item->'lines', '[]'::jsonb)) with ordinality as lines(li, ord)), ''))
$$;
reindex index public.billing_document_lookup;
