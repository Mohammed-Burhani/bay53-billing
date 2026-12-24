-- Store the date of full settlement on the existing invoice or purchase snapshot.
create or replace function billing_private.save_document_snapshot(
  p_org uuid, p_id uuid, p_document jsonb, p_revision integer default null, p_draft_key text default null
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  previous jsonb;
  saved jsonb;
  source_document jsonb;
  billing_address text;
  shipping_address text;
  requested_payment_date text := nullif(p_document->>'paidOn', '');
  payment_date date;
  today date := (now() at time zone 'Asia/Kolkata')::date;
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
  if saved->>'kind' in ('invoice', 'purchase') and saved->>'status' = 'Paid' then
    if requested_payment_date is not null then
      if requested_payment_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then raise exception 'Enter a valid payment date.'; end if;
      payment_date := requested_payment_date::date;
    elsif previous->>'status' = 'Paid' then
      payment_date := (previous->>'paidOn')::date;
    else
      payment_date := today;
    end if;
    if payment_date < (saved->>'date')::date or payment_date > today then
      raise exception 'Payment date must be between the bill date and today.';
    end if;
    if payment_date is not null then saved := saved || jsonb_build_object('paidOn', payment_date); end if;
  end if;

  update public.billing_documents set data = saved where organization_id = p_org and id = p_id;
  return saved;
end
$$;

create index billing_ledger_documents on public.billing_documents (organization_id, kind, issued_on, id)
  where kind <> 'quote' and status not in ('Draft', 'Void');
