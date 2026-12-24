-- Run against an isolated migrated database as an administrator. All fixture data is rolled back.
begin;
insert into auth.users(id) values ('483ff157-d35c-43db-be74-4b4594d26920'), ('bd00dcd0-7ae8-4efa-88ed-21ae843c417c');
set local role authenticated;
select set_config('request.jwt.claim.sub', '483ff157-d35c-43db-be74-4b4594d26920', true);

do $$
<<scenario>>
declare
  org uuid := '483ff157-9542-419e-a79d-2b0e9307cf2f';
  product_id uuid := gen_random_uuid();
  customer_id uuid := gen_random_uuid();
  supplier_id uuid := gen_random_uuid();
  doc_id uuid := gen_random_uuid();
  invoice_id uuid := gen_random_uuid();
  purchase_id uuid := gen_random_uuid();
  example_date text := ((now() at time zone 'Asia/Kolkata')::date)::text;
  count_id uuid := gen_random_uuid();
  draft jsonb;
  line jsonb;
  sale jsonb;
  invoice jsonb;
  marked_paid jsonb;
  purchase jsonb;
  returned jsonb;
  save_result jsonb;
  inventory public.billing_stock%rowtype;
  other_product uuid := gen_random_uuid();
  short_sale_id uuid := gen_random_uuid();
  short_sale jsonb;
  approval jsonb;
  shortage_detail text;
  shortage_hint text;
begin
  assert public.billing_create_organization('Test shop', '27', org) = org;
  assert public.billing_create_organization('Test shop', '27', gen_random_uuid()) = org, 'Workspace retry created a duplicate';
  insert into public.billing_products values (org, product_id, jsonb_build_object(
    'id', product_id, 'name', 'Paper', 'description', 'A4 copier paper', 'sku', 'PPR', 'price', 100, 'gst', 18, 'unit', 'pcs',
    'alternateUnits', jsonb_build_array(jsonb_build_object('unit', 'box', 'factor', 10))));
  insert into public.billing_parties values
    (org, customer_id, jsonb_build_object('id', customer_id, 'role', 'customer', 'name', 'Customer', 'state', '27')),
    (org, supplier_id, jsonb_build_object('id', supplier_id, 'role', 'supplier', 'name', 'Supplier', 'state', '27'));
  inventory := public.billing_count_stock(org, product_id, 20, 0, count_id, 'Opening count');
  assert inventory.quantity = 20 and inventory.revision = 1;
  inventory := public.billing_count_stock(org, product_id, 20, 0, count_id, 'Opening count');
  assert inventory.quantity = 20 and inventory.revision = 1, 'Stock count retry changed the balance or revision';

  line := jsonb_build_object('id', gen_random_uuid(), 'productId', product_id, 'name', 'Paper', 'unit', 'box',
    'baseUnit', 'pcs', 'unitFactor', 10, 'alternateUnits', jsonb_build_array(jsonb_build_object('unit', 'box', 'factor', 10)),
    'quantity', 1, 'price', 1000, 'discount', 0, 'gst', 18);
  draft := jsonb_build_object('kind', 'sale', 'status', 'Completed', 'date', example_date, 'place', '27', 'taxMode', 'exclusive',
    'party', jsonb_build_object('id', customer_id), 'lines', jsonb_build_array(line));
  sale := public.billing_save_document(org, doc_id, draft);
  assert (select quantity from public.billing_stock) = 10;
  assert public.billing_save_document(org, doc_id, draft) = sale;
  assert (select quantity from public.billing_stock) = 10, 'Sale retry recorded stock twice';
  begin
    perform public.billing_save_document(org, doc_id, draft || '{"notes":"Different request"}');
    raise exception 'Accepted a different payload for the same save';
  exception when serialization_failure then null;
  end;

  invoice := public.billing_save_document(org, invoice_id, draft || jsonb_build_object('kind', 'invoice', 'status', 'Unpaid', 'sourceId', doc_id,
    'lines', jsonb_build_array(line || jsonb_build_object('id', gen_random_uuid(), 'sourceLineId', line->>'id'))));
  assert (select quantity from public.billing_stock) = 10, 'Conversion counted the sale and invoice twice';
  begin
    perform public.billing_save_document(org, doc_id, sale || jsonb_build_object('lines', jsonb_build_array(line || '{"quantity":2}')), 1);
    raise exception 'Changed the stock quantity on a sale that was already invoiced';
  exception when raise_exception then
    if sqlerrm not like 'This sale is already invoiced.%' then raise; end if;
  end;
  marked_paid := invoice || jsonb_build_object('status', 'Paid', 'paymentMode', 'cash', 'paidOn', example_date);
  save_result := public.billing_save_document(org, invoice_id, marked_paid, 1);
  assert save_result->>'revision' = '2';
  assert public.billing_save_document(org, invoice_id, marked_paid, 1) = save_result, 'Retry of a successful edit failed';
  assert (select quantity from public.billing_stock) = 10, 'Payment status affected stock';

  returned := draft || jsonb_build_object('kind', 'salesReturn', 'status', 'Recorded', 'sourceId', invoice_id,
    'lines', jsonb_build_array((invoice->'lines'->0) || jsonb_build_object('id', gen_random_uuid(),
      'sourceLineId', invoice->'lines'->0->>'id', 'quantity', 0.4)));
  perform public.billing_save_document(org, gen_random_uuid(), returned);
  assert (select quantity from public.billing_stock) = 14, 'Sales return did not restock the original billing unit';
  begin
    perform public.billing_save_document(org, gen_random_uuid(), returned || jsonb_build_object('lines',
      jsonb_build_array((returned->'lines'->0) || '{"quantity":0.7}')));
    raise exception 'Accepted a return larger than the remaining quantity';
  exception when raise_exception then
    if sqlerrm not like 'A return quantity exceeds%' then raise; end if;
  end;

  purchase := draft || jsonb_build_object('kind', 'purchase', 'status', 'Unpaid', 'reference', 'CHK / 16', 'party', jsonb_build_object('id', supplier_id));
  begin
    perform public.billing_save_document(org, gen_random_uuid(), purchase || '{"reference":"  "}');
    raise exception 'Posted a purchase without a bill reference';
  exception when raise_exception then
    if sqlerrm not like 'Enter the supplier bill number%' then raise; end if;
  end;
  perform public.billing_save_document(org, purchase_id, purchase);
  assert (select quantity from public.billing_stock) = 24;
  begin
    perform public.billing_save_document(org, gen_random_uuid(), purchase || '{"reference":" chk  /  16 "}');
    raise exception 'Accepted a second purchase using the same supplier reference';
  exception when unique_violation then null;
  end;
  perform public.billing_save_document(org, gen_random_uuid(), purchase || jsonb_build_object('kind', 'purchaseReturn', 'status', 'Recorded', 'sourceId', purchase_id,
    'lines', jsonb_build_array(line || jsonb_build_object('id', gen_random_uuid(), 'sourceLineId', line->>'id', 'quantity', 0.5))));
  assert (select quantity from public.billing_stock) = 19, 'Purchase return did not deduct stock';
  begin
    perform public.billing_save_document(org, gen_random_uuid(), draft || jsonb_build_object('lines', jsonb_build_array(line || '{"quantity":2}')));
    raise exception 'Allowed a sale with insufficient stock';
  exception when raise_exception then
    if sqlerrm not like 'Not enough stock for Paper.%' then raise; end if;
  end;
  begin
    perform public.billing_save_document(org, gen_random_uuid(), draft || jsonb_build_object('date', (example_date::date + 1)::text));
    raise exception 'A future-dated sale affected stock today';
  exception when raise_exception then
    if sqlerrm not like 'A document dated in the future%' then raise; end if;
  end;
  begin
    perform public.billing_count_stock(org, product_id, 18, 1, gen_random_uuid(), 'Stale count');
    raise exception 'Overwrote a stock movement with a stale count';
  exception when raise_exception then
    if sqlerrm not like 'Stock changed since%' then raise; end if;
  end;
  assert (select quantity from public.billing_stock) = 19, 'A rejected save changed stock';
  assert (select count(*) from public.billing_documents) = 5, 'A failed save left a document behind';
  assert (select count(*) from public.billing_stock_changes) = 5, 'Stock history includes duplicate or failed movements';

  insert into public.billing_products values (org, other_product, jsonb_build_object(
    'id', other_product, 'name', 'Tape', 'description', 'Clear packing tape', 'sku', 'TAPE', 'price', 10, 'gst', 18, 'unit', 'pcs'));
  perform public.billing_count_stock(org, other_product, 1, 0, gen_random_uuid(), 'Opening count');
  -- Two separate lines for Paper must be combined in its stock unit before comparing balances.
  short_sale := draft || jsonb_build_object('lines', jsonb_build_array(line || '{"quantity":2}', line ||
    jsonb_build_object('id', gen_random_uuid(), 'quantity', 1), jsonb_build_object(
    'id', gen_random_uuid(), 'productId', other_product, 'name', 'Tape', 'unit', 'pcs', 'quantity', 3,
    'price', 10, 'discount', 0, 'gst', 18)));
  begin
    perform public.billing_save_document(org, short_sale_id, short_sale);
    raise exception 'Posted a sale without shortage approval';
  exception when raise_exception then
    get stacked diagnostics shortage_detail = pg_exception_detail, shortage_hint = pg_exception_hint;
    assert shortage_hint = 'bay53_stock_shortage';
    approval := shortage_detail::jsonb;
    assert jsonb_array_length(approval) = 2;
    assert approval @> jsonb_build_array(jsonb_build_object('productId', product_id, 'available', '19', 'required', '30', 'balance', '-11'));
  end;
  assert (select count(*) from public.billing_documents) = 5;
  assert (select quantity from public.billing_stock where billing_stock.product_id = other_product) = 1;
  inventory := public.billing_count_stock(org, product_id, 18, 5, gen_random_uuid(), 'Updated count');
  assert inventory.quantity = 18;
  begin
    perform public.billing_save_document(org, short_sale_id, short_sale || jsonb_build_object('stockShortageApproval', approval));
    raise exception 'Posted a sale with an outdated shortage approval';
  exception when raise_exception then
    get stacked diagnostics shortage_detail = pg_exception_detail, shortage_hint = pg_exception_hint;
    assert shortage_hint = 'bay53_stock_shortage';
    approval := shortage_detail::jsonb;
    assert approval @> jsonb_build_array(jsonb_build_object('productId', product_id, 'balance', '-12'));
  end;
  short_sale := short_sale || jsonb_build_object('stockShortageApproval', approval);
  sale := public.billing_save_document(org, short_sale_id, short_sale);
  assert not (sale ? 'stockShortageApproval');
  assert public.billing_save_document(org, short_sale_id, short_sale) = sale;
  assert (select quantity from public.billing_stock where billing_stock.product_id = scenario.product_id) = -12;
  assert (select quantity from public.billing_stock where billing_stock.product_id = other_product) = -2;

  perform public.billing_save_document(org, gen_random_uuid(), sale || jsonb_build_object(
    'kind', 'invoice', 'status', 'Unpaid', 'sourceId', short_sale_id, 'lines',
      (select jsonb_agg(item || jsonb_build_object('id', gen_random_uuid(), 'sourceLineId', item->>'id'))
       from jsonb_array_elements(sale->'lines') item)));
  assert (select quantity from public.billing_stock where billing_stock.product_id = scenario.product_id) = -12,
    'Invoicing the sale deducted its stock again';
  perform public.billing_save_document(org, gen_random_uuid(), purchase || '{"reference":"RESTOCK-1"}');
  assert (select quantity from public.billing_stock where billing_stock.product_id = scenario.product_id) = -2,
    'A purchase should partially replenish negative stock';
end
$$;

select set_config('request.jwt.claim.sub', 'bd00dcd0-7ae8-4efa-88ed-21ae843c417c', true);
do $$
declare
  other_org uuid := '483ff157-9542-419e-a79d-2b0e9307cf2f';
begin
  perform public.billing_create_organization('Other shop', '29');
  assert (select count(*) from public.billing_documents where organization_id = other_org) = 0;
  assert (select count(*) from public.billing_stock where organization_id = other_org) = 0;
  assert (select count(*) from public.billing_stock_changes where organization_id = other_org) = 0;
  begin
    perform public.billing_save_document(other_org, gen_random_uuid(), '{}'::jsonb);
    raise exception 'Another workspace could submit a billing document';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.billing_count_stock(other_org, gen_random_uuid(), 1, 0, gen_random_uuid(), 'Invalid workspace');
    raise exception 'Another workspace could count stock';
  exception when insufficient_privilege then null;
  end;
end
$$;
rollback;
