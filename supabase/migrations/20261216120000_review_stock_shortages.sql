-- Existing sale and invoice saves still block shortages unless the user approves the exact balances.
alter table public.billing_stock drop constraint billing_stock_quantity_check;

create function billing_private.apply_document_stock(p_org uuid, previous jsonb, saved jsonb, source_document jsonb, approval jsonb)
returns void
language plpgsql set search_path = ''
as $$
declare
  movement record;
  current_stock public.billing_stock%rowtype;
  product_name text;
  projected numeric;
  shortages jsonb := '[]'::jsonb;
  can_approve boolean := saved->>'kind' in ('sale', 'invoice') and saved->>'status' not in ('Draft', 'Void');
  sale_already_invoiced boolean := saved->>'kind' = 'sale' and exists (
    select from public.billing_documents where organization_id = p_org and source_id = (saved->>'id')::uuid
      and kind = 'invoice' and status not in ('Draft', 'Void')
  );
  source_sale_is_posted boolean := source_document->>'kind' = 'sale' and source_document->>'status' not in ('Draft', 'Void');
begin
  if sale_already_invoiced then
    if exists (
      select from billing_private.stock_lines(p_org, previous) before_save
      full join billing_private.stock_lines(p_org, saved) after_save using (product_id)
      where before_save.amount is distinct from after_save.amount
    ) then raise exception 'This sale is already invoiced. Update stock quantities on the linked invoice.'; end if;
    return;
  end if;
  if saved->>'kind' not in ('sale', 'invoice', 'purchase', 'salesReturn', 'purchaseReturn') then return; end if;
  for movement in
    select effect.product_id, sum(effect.amount) as amount
    from (
      select * from billing_private.stock_lines(p_org, saved)
      union all
      select product_id, -amount from billing_private.stock_lines(p_org, previous)
      union all
      -- Posting an invoice replaces its sale's movement. Voiding the invoice restores it.
      select product_id, amount * (
        case when previous->>'status' not in ('Draft', 'Void') then 1 else 0 end
        - case when saved->>'status' not in ('Draft', 'Void') then 1 else 0 end
      ) from billing_private.stock_lines(p_org, source_document)
      where saved->>'kind' = 'invoice' and source_sale_is_posted
    ) effect
    group by effect.product_id having sum(effect.amount) <> 0
    order by effect.product_id
  loop
    select * into strict current_stock from public.billing_stock where organization_id = p_org and product_id = movement.product_id;
    select data->>'name' into product_name from public.billing_products where organization_id = p_org and id = movement.product_id;
    if (saved->>'date')::date < current_stock.started_on then
      raise exception 'Stock tracking for % started on %. Use a current document date or record a physical stock count.', product_name, current_stock.started_on;
    end if;
    if (saved->>'date')::date > (now() at time zone 'Asia/Kolkata')::date then
      raise exception 'A document dated in the future cannot change current stock. Keep it as a draft until it takes effect.';
    end if;
    if exists (
      select from jsonb_array_elements(coalesce(previous->'lines', '[]'::jsonb) || coalesce(source_document->'lines', '[]'::jsonb)) line
      where line->>'productId' = movement.product_id::text
        and coalesce(line->>'baseUnit', line->>'unit') is distinct from current_stock.unit
    ) then raise exception 'The earlier billing unit for % differs from its stock unit. Reconcile the stock before changing this document.', product_name; end if;
    if saved->>'status' not in ('Draft', 'Void') and exists (
      select from jsonb_array_elements(saved->'lines') line
      join public.billing_products product on product.organization_id = p_org and product.id = movement.product_id
      where line->>'productId' = movement.product_id::text and (
        coalesce(line->>'baseUnit', line->>'unit') is distinct from current_stock.unit
        or (line->>'quantity')::numeric <> round((line->>'quantity')::numeric, 3)
        or not (
          (line->>'unit' = current_stock.unit and coalesce((line->>'unitFactor')::numeric, 1) = 1)
          or exists (select from jsonb_array_elements(coalesce(product.data->'alternateUnits', '[]'::jsonb)) option
            where option->>'unit' = line->>'unit' and option->'factor' = line->'unitFactor')
          or exists (select from jsonb_array_elements(coalesce(previous->'lines', '[]'::jsonb) || coalesce(source_document->'lines', '[]'::jsonb)) original
            where original->>'productId' = line->>'productId' and original->>'unit' = line->>'unit'
              and original->>'id' in (line->>'id', line->>'sourceLineId')
              and original->'unitFactor' is not distinct from line->'unitFactor')
        )
      )
    ) then raise exception 'Choose a current billing unit for % and use at most three decimal places for its quantity.', product_name; end if;
    projected := round(current_stock.quantity + movement.amount, 9);
    if movement.amount < 0 and projected < 0 then
      if not can_approve then
        raise exception 'Not enough stock for %. Current stock is % %. Review the quantity or record a stock correction.', product_name, trim_scale(current_stock.quantity), current_stock.unit;
      end if;
      shortages := shortages || jsonb_build_array(jsonb_build_object(
        'productId', movement.product_id, 'name', product_name, 'unit', current_stock.unit,
        'available', trim_scale(current_stock.quantity)::text, 'required', trim_scale(-movement.amount)::text,
        'balance', trim_scale(projected)::text
      ));
    end if;
    update public.billing_stock set quantity = quantity + movement.amount, revision = revision + 1
      where organization_id = p_org and product_id = movement.product_id returning * into current_stock;
    insert into public.billing_stock_changes(organization_id, product_id, revision, change, balance, document_id)
      values (p_org, movement.product_id, current_stock.revision, movement.amount, current_stock.quantity, (saved->>'id')::uuid);
  end loop;
  -- A shortage rolls back the whole save, including these provisional movements and the document number.
  if shortages <> '[]'::jsonb and approval is distinct from shortages then
    raise exception 'Not enough stock for %. Review the shortages before posting.', shortages->0->>'name'
      using hint = 'bay53_stock_shortage', detail = shortages::text;
  end if;
end
$$;
revoke all on function billing_private.apply_document_stock(uuid, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;

create or replace function billing_private.save_document_with_stock(p_org uuid, p_id uuid, p_document jsonb, p_revision integer default null, p_draft_key text default null)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '4s'
as $$
declare
  previous jsonb;
  source_document jsonb;
  saved jsonb;
  fingerprint text := encode(sha256(convert_to(p_document::text, 'UTF8')), 'hex');
  prior_fingerprint text;
  actor_id uuid := auth.uid();
begin
  if billing_private.member_role(p_org) is null then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select data into previous from public.billing_documents where organization_id = p_org and id = p_id;
  select receipt.fingerprint into prior_fingerprint from billing_private.document_save_receipts receipt
    where receipt.organization_id = p_org and receipt.document_id = p_id and receipt.user_id = actor_id
      and receipt.base_revision = coalesce(p_revision, 0);
  if found then
    if prior_fingerprint is distinct from fingerprint then
      raise exception 'This document was already saved. Reopen it from the register before making more changes.' using errcode = '40001';
    end if;
    if p_draft_key is not null then
      delete from public.billing_drafts draft where draft.organization_id = p_org and draft.user_id = actor_id
        and draft.draft_key = p_draft_key and draft.data = (p_document - 'stockShortageApproval');
    end if;
    return previous;
  end if;
  if previous is not null and p_revision is null then
    raise exception 'This document was already saved. Open it from the register before making more changes.' using errcode = '40001';
  end if;
  if jsonb_typeof(p_document->'lines') = 'array' and exists (
    select from jsonb_array_elements(p_document->'lines') line
    where line->>'gstUnconfirmed' = 'true' or line->>'rateUnconfirmed' = 'true'
  ) then raise exception 'Enter the unit price and GST rate for each custom item.'; end if;
  if (previous is null or previous->>'status' = 'Draft') and p_document->>'status' not in ('Draft', 'Void') then
    if p_document->>'kind' in ('salesReturn', 'purchaseReturn') and nullif(p_document->>'sourceId', '') is null then
      raise exception 'Start this return from the original invoice, sale, or purchase.';
    end if;
    if p_document->>'kind' = 'purchase' and billing_private.clean_reference(p_document->>'reference') = '' then
      raise exception 'Enter the supplier bill number in External reference.';
    end if;
  end if;
  saved := billing_private.save_document_snapshot(p_org, p_id, p_document, p_revision, p_draft_key);
  if (p_document#>>'{company,state}' is not null and p_document#>>'{company,state}' is distinct from saved#>>'{company,state}')
    or (p_document#>>'{party,state}' is not null and p_document#>>'{party,state}' is distinct from saved#>>'{party,state}')
    or (p_document#>>'{party,gstin}' is not null and p_document#>>'{party,gstin}' is distinct from saved#>>'{party,gstin}') then
    raise exception 'The business or party tax details changed. Refresh the details before saving.';
  end if;
  if saved ? 'sourceId' then
    select data into source_document from public.billing_documents where organization_id = p_org and id = (saved->>'sourceId')::uuid;
  end if;
  perform billing_private.apply_document_stock(p_org, previous, saved, source_document, p_document->'stockShortageApproval');
  insert into billing_private.document_save_receipts values (p_org, p_id, actor_id, coalesce(p_revision, 0), fingerprint);
  return saved;
end
$$;

drop function billing_private.apply_document_stock(uuid, jsonb, jsonb, jsonb);
