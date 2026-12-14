-- Keep document retries, stock movements and numbering in the same transaction.
alter function public.billing_save_document(uuid, uuid, jsonb, integer, text) set schema billing_private;
alter function billing_private.billing_save_document(uuid, uuid, jsonb, integer, text) rename to save_document_snapshot;
revoke all on function billing_private.save_document_snapshot(uuid, uuid, jsonb, integer, text) from public, anon, authenticated;

create table billing_private.document_save_receipts (
  organization_id uuid not null,
  document_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  base_revision integer not null,
  fingerprint text not null,
  primary key (organization_id, document_id, user_id, base_revision),
  foreign key (organization_id, document_id) references public.billing_documents(organization_id, id) on delete cascade
);
revoke all on billing_private.document_save_receipts from public, anon, authenticated;

create index billing_supplier_reference_check on public.billing_documents (
  organization_id, (data#>>'{party,id}'), billing_private.clean_reference(data->>'reference'),
  (extract(year from issued_on - interval '3 months'))
) where kind = 'purchase' and status <> 'Void';

create table public.billing_stock (
  organization_id uuid not null,
  product_id uuid not null,
  unit text not null,
  quantity numeric(27, 9) not null check (quantity >= 0),
  revision integer not null check (revision > 0),
  started_on date not null default ((now() at time zone 'Asia/Kolkata')::date),
  primary key (organization_id, product_id),
  foreign key (organization_id, product_id) references public.billing_products(organization_id, id) on delete cascade
);

create table public.billing_stock_changes (
  organization_id uuid not null,
  product_id uuid not null,
  revision integer not null,
  change numeric(27, 9) not null,
  balance numeric(27, 9) not null,
  document_id uuid,
  count_id uuid unique,
  reason text,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (organization_id, product_id, revision),
  foreign key (organization_id, product_id) references public.billing_stock(organization_id, product_id) on delete cascade,
  foreign key (organization_id, document_id) references public.billing_documents(organization_id, id) on delete cascade
);

alter table public.billing_stock enable row level security;
alter table public.billing_stock_changes enable row level security;
revoke all on public.billing_stock, public.billing_stock_changes from public, anon, authenticated;
grant select on public.billing_stock, public.billing_stock_changes to authenticated;
create policy billing_stock_read on public.billing_stock for select to authenticated using (billing_private.member_role(organization_id) is not null);
create policy billing_stock_changes_read on public.billing_stock_changes for select to authenticated using (billing_private.member_role(organization_id) is not null);

create function billing_private.keep_stock_unit() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.data->>'unit' is distinct from new.data->>'unit' and exists (
    select from public.billing_stock where organization_id = old.organization_id and product_id = old.id
  ) then raise exception 'Keep the base unit of a stock-tracked product. Use an alternate billing unit instead.'; end if;
  return new;
end
$$;
revoke all on function billing_private.keep_stock_unit() from public, anon, authenticated;
create trigger billing_keep_stock_unit before update of data on public.billing_products
  for each row execute function billing_private.keep_stock_unit();

create function public.billing_count_stock(p_org uuid, p_product uuid, p_quantity numeric, p_revision integer, p_count_id uuid, p_reason text)
returns public.billing_stock
language plpgsql security definer set search_path = '' set lock_timeout = '4s'
as $$
declare
  current_stock public.billing_stock%rowtype;
  prior_count public.billing_stock_changes%rowtype;
  base_unit text;
  before_count numeric;
begin
  if billing_private.member_role(p_org) is null then
    raise exception 'You do not have access to this workspace.' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity not between 0 and 999999999 or p_quantity <> round(p_quantity, 9)
    or p_revision is null or p_revision < 0 or p_count_id is null or coalesce(length(btrim(p_reason)), 0) not between 1 and 120 then
    raise exception 'Enter a stock count and a reason.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text, 1749));
  select data->>'unit' into base_unit from public.billing_products where organization_id = p_org and id = p_product for update;
  if not found then raise exception 'This product is no longer available.'; end if;
  select * into current_stock from public.billing_stock where organization_id = p_org and product_id = p_product;
  select * into prior_count from public.billing_stock_changes where count_id = p_count_id and organization_id = p_org;
  if found then
    if prior_count.product_id = p_product and prior_count.balance = p_quantity and prior_count.reason = btrim(p_reason)
      and prior_count.revision = p_revision + 1 then return current_stock; end if;
    raise exception 'This stock count was already submitted. Refresh before recording another count.';
  end if;
  if coalesce(current_stock.revision, 0) <> p_revision then
    raise exception 'Stock changed since you opened this product. Refresh the balance and count again.';
  end if;
  before_count := coalesce(current_stock.quantity, 0);
  insert into public.billing_stock as stock (organization_id, product_id, unit, quantity, revision)
    values (p_org, p_product, base_unit, p_quantity, p_revision + 1)
    on conflict (organization_id, product_id) do update set quantity = excluded.quantity, revision = excluded.revision
    returning stock.* into current_stock;
  insert into public.billing_stock_changes(organization_id, product_id, revision, change, balance, count_id, reason)
    values (p_org, p_product, current_stock.revision, p_quantity - before_count, p_quantity, p_count_id, btrim(p_reason));
  return current_stock;
end
$$;
revoke all on function public.billing_count_stock(uuid, uuid, numeric, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.billing_count_stock(uuid, uuid, numeric, integer, uuid, text) to authenticated;

create function billing_private.stock_lines(p_org uuid, document jsonb)
returns table (product_id uuid, amount numeric)
language sql stable set search_path = ''
as $$
  select stock.product_id, sum((line->>'quantity')::numeric * coalesce((line->>'unitFactor')::numeric, 1))
    * case when document->>'kind' in ('purchase', 'salesReturn') then 1 else -1 end
  from jsonb_array_elements(document->'lines') line
  join public.billing_stock stock on stock.organization_id = p_org and stock.product_id::text = line->>'productId'
  where document->>'status' not in ('Draft', 'Void')
    and document->>'kind' in ('sale', 'invoice', 'purchase', 'salesReturn', 'purchaseReturn')
  group by stock.product_id
$$;
revoke all on function billing_private.stock_lines(uuid, jsonb) from public, anon, authenticated;

create function billing_private.apply_document_stock(p_org uuid, previous jsonb, saved jsonb, source_document jsonb)
returns void
language plpgsql set search_path = ''
as $$
declare
  movement record;
  current_stock public.billing_stock%rowtype;
  product_name text;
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
    if current_stock.quantity + movement.amount < 0 then
      raise exception 'Not enough stock for %. % % available. Check the quantity, record the purchase, or correct the stock count.', product_name, trim_scale(current_stock.quantity), current_stock.unit;
    end if;
    update public.billing_stock set quantity = quantity + movement.amount, revision = revision + 1
      where organization_id = p_org and product_id = movement.product_id returning * into current_stock;
    insert into public.billing_stock_changes(organization_id, product_id, revision, change, balance, document_id)
      values (p_org, movement.product_id, current_stock.revision, movement.amount, current_stock.quantity, (saved->>'id')::uuid);
  end loop;
end
$$;
revoke all on function billing_private.apply_document_stock(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;

create function public.billing_save_document(p_org uuid, p_id uuid, p_document jsonb, p_revision integer default null, p_draft_key text default null)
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
        and draft.draft_key = p_draft_key and draft.data = p_document;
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
  perform billing_private.apply_document_stock(p_org, previous, saved, source_document);
  insert into billing_private.document_save_receipts values (p_org, p_id, actor_id, coalesce(p_revision, 0), fingerprint);
  return saved;
end
$$;
revoke all on function public.billing_save_document(uuid, uuid, jsonb, integer, text) from public, anon, authenticated;
grant execute on function public.billing_save_document(uuid, uuid, jsonb, integer, text) to authenticated;

-- The existing two-argument call still works for previously deployed clients.
drop function public.billing_create_organization(text, text);
create function public.billing_create_organization(p_name text, p_state text, p_request_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' set lock_timeout = '4s'
as $$
declare
  v_id uuid := coalesce(p_request_id, gen_random_uuid());
  v_user uuid := auth.uid();
begin
  if v_user is null then raise exception 'Sign in to create a workspace.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_user::text, 1750));
  select organization_id into v_id from public.billing_members where user_id = v_user order by organization_id limit 1;
  if found then return v_id; end if;
  v_id := coalesce(p_request_id, gen_random_uuid());
  insert into public.billing_organizations (id, profile)
    values (v_id, jsonb_build_object('name', btrim(p_name), 'state', p_state, 'gstin', '', 'address', ''));
  insert into public.billing_members(organization_id, user_id, role) values (v_id, v_user, 'owner');
  return v_id;
end
$$;
revoke all on function public.billing_create_organization(text, text, uuid) from public, anon, authenticated;
grant execute on function public.billing_create_organization(text, text, uuid) to authenticated;
