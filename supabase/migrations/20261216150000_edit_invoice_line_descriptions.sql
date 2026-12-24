-- Let invoices update line descriptions while retaining description snapshots on existing returns.
create or replace function billing_private.save_document_core(
  p_org uuid, p_id uuid, p_document jsonb, p_revision integer default null, p_draft_key text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_previous public.billing_documents%rowtype;
  v_source public.billing_documents%rowtype;
  v_source_id uuid := nullif(p_document->>'sourceId', '')::uuid;
  v_party_id uuid := nullif(p_document#>>'{party,id}', '')::uuid;
  v_kind text := p_document->>'kind';
  v_status text := p_document->>'status';
  v_date date := (p_document->>'date')::date;
  v_due date := nullif(p_document->>'due', '')::date;
  v_place text := p_document->>'place';
  v_mode text := p_document->>'taxMode';
  v_prefix text;
  v_serial bigint;
  v_number text;
  v_lines jsonb := p_document->'lines';
  v_party jsonb;
  v_company jsonb;
  v_saved jsonb;
  v_revision integer;
  v_inward boolean := v_kind in ('purchase', 'purchaseReturn');
  v_quantity_return boolean := v_kind in ('salesReturn', 'purchaseReturn');
  v_reference text := btrim(coalesce(p_document->>'reference', ''));
  v_year numeric := extract(year from v_date - interval '3 months');
begin
  if billing_private.member_role(p_org) is null then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;
  -- All document mutations in one organization share a lock. Return limits, source
  -- conversions, duplicate references and the number counter are checked under it.
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select * into v_previous from public.billing_documents where organization_id = p_org and id = p_id;
  if found then
    if p_revision is null then
      -- The same client request can be retried safely if the first response was lost.
      if v_previous.kind is distinct from v_kind then raise exception 'Document ID is already in use.'; end if;
      if p_draft_key is not null then
        delete from public.billing_drafts where organization_id = p_org and user_id = auth.uid() and draft_key = p_draft_key;
      end if;
      return v_previous.data;
    end if;
    if p_revision <> v_previous.revision then
      raise exception 'This document changed after you started editing it.' using errcode = '40001';
    end if;
    if v_previous.kind is distinct from v_kind or v_previous.source_id is distinct from v_source_id then
      raise exception 'An existing document keeps its type and source.';
    end if;
  elsif p_revision is not null then
    raise exception 'This document is no longer available.';
  end if;

  v_prefix := case v_kind
    when 'quote' then 'QT' when 'sale' then 'SAL' when 'invoice' then 'INV' when 'purchase' then 'PUR'
    when 'salesReturn' then 'SR' when 'purchaseReturn' then 'PR' when 'credit' then 'CN' when 'debit' then 'DN'
  end;
  if p_id is null or v_prefix is null or v_date is null or coalesce(v_place, '') !~ '^[0-9]{2}$'
     or coalesce(v_mode, '') not in ('exclusive', 'inclusive') or char_length(v_reference) > 60 then
    raise exception 'Check the document type, dates, place of supply, and reference.';
  end if;
  if v_due < v_date then raise exception 'The due date must be on or after the document date.'; end if;
  if not coalesce(case v_kind
     when 'quote' then v_status in ('Draft', 'Sent', 'Accepted', 'Void')
     when 'sale' then v_status in ('Draft', 'Completed', 'Void')
     when 'invoice' then v_status in ('Draft', 'Unpaid', 'Paid', 'Void')
     when 'purchase' then v_status in ('Draft', 'Unpaid', 'Paid', 'Void')
     else v_status in ('Draft', 'Recorded', 'Void') end, false) then
    raise exception 'Choose a valid document status.';
  end if;

  if jsonb_typeof(v_lines) is distinct from 'array' or jsonb_array_length(v_lines) = 0 then
    raise exception 'Add at least one named line item.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_lines) li
    where nullif(btrim(li->>'id'), '') is null or nullif(btrim(li->>'name'), '') is null
      or jsonb_typeof(li->'quantity') is distinct from 'number' or (li->>'quantity')::numeric not between 0.001 and 999999999
      or jsonb_typeof(li->'price') is distinct from 'number' or (li->>'price')::numeric not between 0 and 999999999
      or jsonb_typeof(li->'discount') is distinct from 'number' or (li->>'discount')::numeric not between 0 and 100
      or jsonb_typeof(li->'gst') is distinct from 'number' or (li->>'gst')::numeric not between 0 and 100
  ) or jsonb_array_length(v_lines) <> (select count(distinct li->>'id') from jsonb_array_elements(v_lines) li) then
    raise exception 'Each line needs a name, a positive quantity, and valid rates.';
  end if;
  if v_kind = 'invoice' and exists (
    select from jsonb_array_elements(v_lines) li where li ? 'description'
      and (jsonb_typeof(li->'description') is distinct from 'string' or length(li->>'description') > 1000)
  ) then raise exception 'Keep each item description within 1,000 characters.'; end if;

  if v_source_id is not null then
    select * into v_source from public.billing_documents where organization_id = p_org and id = v_source_id;
    if not found then raise exception 'The linked document is no longer available.'; end if;
    if v_source.issued_on > v_date then raise exception 'Use a date on or after the linked document date.'; end if;
    if (v_status <> 'Void' and (v_source.status = 'Void' or (v_source.kind <> 'quote' and v_source.status = 'Draft'))) or not (
        (v_source.kind = 'quote' and v_kind in ('sale', 'invoice')) or
        (v_source.kind = 'sale' and v_kind in ('invoice', 'salesReturn')) or
        (v_source.kind = 'invoice' and v_kind in ('salesReturn', 'credit', 'debit')) or
        (v_source.kind = 'purchase' and v_kind = 'purchaseReturn')
    ) then raise exception 'This reference cannot be used in its current status.'; end if;

    if v_status <> 'Void' and (v_source.kind = 'quote' or v_source.kind = 'sale') and exists (
      select 1 from public.billing_documents d
       where d.organization_id = p_org and d.source_id = v_source_id and d.id <> p_id and d.status <> 'Void'
         and (d.kind in ('invoice', 'sale') or (v_kind = 'invoice' and d.kind = 'salesReturn'))
    ) then raise exception 'This reference already has an active conversion or return.'; end if;

    v_party := coalesce(v_previous.data->'party', v_source.data->'party');
    v_company := coalesce(v_previous.data->'company', v_source.data->'company');
    if v_quantity_return and v_status <> 'Void' then
      if v_place is distinct from v_source.data->>'place' or v_mode is distinct from v_source.data->>'taxMode' then
        raise exception 'A linked return uses the tax settings of its source.';
      end if;
      if v_source.kind = 'invoice' then
        -- New return lines take the current invoice description. Saved lines keep their snapshot.
        select jsonb_agg(
          case when description.value is null then li - 'description'
            else jsonb_set(li, '{description}', description.value) end order by position)
        into v_lines
        from jsonb_array_elements(v_lines) with ordinality as entry(li, position)
        cross join lateral (
          select coalesce(
            (select item from jsonb_array_elements(v_previous.data->'lines') item where item->>'sourceLineId' = li->>'sourceLineId'),
            (select item from jsonb_array_elements(v_source.data->'lines') item where item->>'id' = li->>'sourceLineId')
          )->'description' as value
        ) description;
      end if;
      if exists (
        select 1 from jsonb_array_elements(v_lines) li
        left join lateral (
          select item from jsonb_array_elements(v_source.data->'lines') item where item->>'id' = li->>'sourceLineId'
        ) original on true
        where original.item is null
          or (li - 'id' - 'sourceLineId' - 'quantity' - 'description') is distinct from
            (original.item - 'id' - 'sourceLineId' - 'quantity' - 'description')
          or (v_source.kind <> 'invoice' and (li->'description') is distinct from (original.item->'description'))
      ) or jsonb_array_length(v_lines) <> (select count(distinct li->>'sourceLineId') from jsonb_array_elements(v_lines) li) then
        raise exception 'A linked return must use the original rates and items.';
      end if;
      if exists (
        select 1 from jsonb_array_elements(v_lines) li
        join lateral jsonb_array_elements(v_source.data->'lines') original on original->>'id' = li->>'sourceLineId'
        where (li->>'quantity')::numeric + coalesce((
          select sum((returned->>'quantity')::numeric) from public.billing_documents d
          cross join lateral jsonb_array_elements(d.data->'lines') returned
          where d.organization_id = p_org and d.source_id = v_source_id and d.id <> p_id and d.status <> 'Void'
            and d.kind in ('salesReturn', 'purchaseReturn') and returned->>'sourceLineId' = li->>'sourceLineId'
        ), 0) > (original->>'quantity')::numeric
      ) then raise exception 'A return quantity exceeds what remains on the source document.'; end if;
    end if;
  else
    if v_previous.data#>>'{party,id}' = v_party_id::text then
      v_party := v_previous.data->'party';
    else
      select data into v_party from public.billing_parties where organization_id = p_org and id = v_party_id;
    end if;
    select coalesce(v_previous.data->'company', profile) into v_company from public.billing_organizations where id = p_org;
  end if;

  if v_party is null or (v_party->>'role') is distinct from (case when v_inward then 'supplier' else 'customer' end) then
    raise exception 'Select a valid customer or supplier from this workspace.';
  end if;
  if v_kind = 'purchase' and v_status <> 'Void' and billing_private.clean_reference(v_reference) <> '' and exists (
    select 1 from public.billing_documents d
    where d.organization_id = p_org and d.kind = 'purchase' and d.id <> p_id and d.status <> 'Void'
      and d.data#>>'{party,id}' = v_party->>'id'
      and extract(year from d.issued_on - interval '3 months') = v_year
      and billing_private.clean_reference(d.data->>'reference') = billing_private.clean_reference(v_reference)
  ) then raise exception 'This supplier reference was already recorded this financial year.' using errcode = '23505'; end if;

  if exists (
    select 1 from public.billing_documents d where d.organization_id = p_org and d.source_id = p_id and d.status <> 'Void'
      and (d.issued_on < v_date or v_status = 'Void' or (v_status = 'Draft' and v_kind <> 'quote'))
  ) then raise exception 'The date or status conflicts with active linked documents.'; end if;

  if exists (
    select 1 from public.billing_documents d
    cross join lateral jsonb_array_elements(d.data->'lines') returned
    left join lateral (
      select item from jsonb_array_elements(v_lines) item where item->>'id' = returned->>'sourceLineId'
    ) original on true
    where d.organization_id = p_org and d.source_id = p_id and d.status <> 'Void' and d.kind in ('salesReturn', 'purchaseReturn')
      and (original.item is null
        or (original.item - 'id' - 'sourceLineId' - 'quantity' - 'description') is distinct from
          (returned - 'id' - 'sourceLineId' - 'quantity' - 'description')
        or (v_kind <> 'invoice' and (original.item->'description') is distinct from (returned->'description'))
        or v_place is distinct from d.data->>'place' or v_mode is distinct from d.data->>'taxMode'
        or (v_party->>'id') is distinct from (d.data#>>'{party,id}')
        or (original.item->>'quantity')::numeric < (
          select sum((used->>'quantity')::numeric) from public.billing_documents r
          cross join lateral jsonb_array_elements(r.data->'lines') used
          where r.organization_id = p_org and r.source_id = p_id and r.status <> 'Void'
            and r.kind in ('salesReturn', 'purchaseReturn') and used->>'sourceLineId' = returned->>'sourceLineId'
        )
      )
  ) then raise exception 'Keep the rates, tax settings, and quantities used in linked returns.'; end if;

  if v_previous.id is null then
    insert into public.billing_number_counters as counter (organization_id, kind, last_number) values (p_org, v_kind, 1001)
    on conflict (organization_id, kind) do update set last_number = counter.last_number + 1
    returning last_number into v_serial;
    v_number := v_prefix || '-' || v_serial;
    v_revision := 1;
  else
    v_number := v_previous.number;
    v_revision := v_previous.revision + 1;
  end if;

  v_saved := jsonb_build_object(
    'id', p_id, 'kind', v_kind, 'number', v_number, 'revision', v_revision, 'status', v_status, 'date', v_date,
    'due', coalesce(v_due::text, ''), 'place', v_place, 'taxMode', v_mode, 'party', v_party, 'company', v_company,
    'lines', v_lines, 'reference', v_reference, 'notes', coalesce(p_document->>'notes', '')
  );
  if v_source_id is not null then v_saved := v_saved || jsonb_build_object('sourceId', v_source_id); end if;
  insert into public.billing_documents(organization_id, id, kind, number, status, issued_on, source_id, revision, data)
    values (p_org, p_id, v_kind, v_number, v_status, v_date, v_source_id, v_revision, v_saved)
    on conflict (organization_id, id) do update
      set status = excluded.status, issued_on = excluded.issued_on, revision = excluded.revision, data = excluded.data;
  if p_draft_key is not null then
    delete from public.billing_drafts where organization_id = p_org and user_id = auth.uid() and draft_key = p_draft_key;
  end if;
  return v_saved;
end
$$;
