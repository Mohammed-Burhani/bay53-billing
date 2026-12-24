-- Run against an isolated migrated database. This test rolls back its sample records.
begin;
insert into auth.users(id) values ('63159031-38ed-49c8-9ea8-93bb7a4548cc');
set local role authenticated;
select set_config('request.jwt.claim.sub', '63159031-38ed-49c8-9ea8-93bb7a4548cc', true);

do $$
declare
  org uuid := gen_random_uuid();
  onion uuid := gen_random_uuid();
  undescribed_item uuid := gen_random_uuid();
  customer uuid := gen_random_uuid();
  supplier uuid := gen_random_uuid();
  quote_id uuid := gen_random_uuid();
  sale_id uuid := gen_random_uuid();
  invoice_id uuid := gen_random_uuid();
  sales_return_id uuid := gen_random_uuid();
  purchase_id uuid := gen_random_uuid();
  today text := ((now() at time zone 'Asia/Kolkata')::date)::text;
  conversions jsonb := '[{"unit":"pcs","factor":0.12},{"unit":"g","factor":0.001}]';
  item jsonb;
  line jsonb;
  document jsonb;
  sale_lines jsonb;
  invoice_lines jsonb;
  purchase_lines jsonb;
  purchase jsonb;
  sold jsonb;
  invoiced jsonb;
  credited jsonb;
begin
  perform public.billing_create_organization('Produce Shop', '27', org);
  insert into public.billing_parties values
    (org, customer, jsonb_build_object('id', customer, 'role', 'customer', 'name', 'Customer', 'state', '27')),
    (org, supplier, jsonb_build_object('id', supplier, 'role', 'supplier', 'name', 'Supplier', 'state', '27'));

  item := jsonb_build_object('id', onion, 'name', 'Onions', 'description', 'Loose red onions', 'sku', '', 'price', 100, 'gst', 0, 'unit', 'kg', 'alternateUnits', conversions);
  begin
    perform public.billing_create_stock_product(org, undescribed_item,
      (item - 'description') || jsonb_build_object('id', undescribed_item), 0);
    raise exception 'Accepted a stock product without a description';
  exception when check_violation then null;
  end;
  perform public.billing_create_stock_product(org, onion, item, 50);
  perform public.billing_create_stock_product(org, onion, item, 50);
  assert (select quantity from public.billing_stock where product_id = onion) = 50;
  assert (select count(*) from public.billing_stock_changes where product_id = onion) = 1, 'Opening count duplicated on retry';

  begin
    update public.billing_products set data = data || jsonb_build_object('description', E' \t\n') where id = onion;
    raise exception 'Accepted a whitespace-only description';
  exception when check_violation then null;
  end;
  begin
    perform public.billing_create_stock_product(org, gen_random_uuid(),
      item || jsonb_build_object('id', gen_random_uuid()), 0);
    raise exception 'Accepted a product with a mismatched record ID';
  exception when check_violation then null;
  end;
  begin
    perform public.billing_create_stock_product(org, onion, item, 51);
    raise exception 'Created a different opening balance with a retried request';
  exception when raise_exception then
    if sqlerrm not like 'This item was already created.%' then raise; end if;
  end;
  begin
    update public.billing_products set data = data || '{"alternateUnits":[{"unit":"jars-and-scoops","factor":3}]}' where id = onion;
    raise exception 'Accepted a new free-text unit';
  exception when raise_exception then
    if sqlerrm not like 'Choose new billing units from the unit list.%' then raise; end if;
  end;
  begin
    update public.billing_products set data = data || '{"alternateUnits":[{"unit":"kg","factor":3}]}' where id = onion;
    raise exception 'Accepted the stock unit as a separate conversion';
  exception when check_violation then null;
  end;

  line := jsonb_build_object('id', 'quote-line', 'name', 'Onions', 'description', item->>'description', 'productId', onion, 'unit', 'pcs', 'quantity', 100,
    'price', 12, 'discount', 0, 'gst', 0, 'unitFactor', 0.12, 'baseUnit', 'kg', 'basePrice', 100, 'alternateUnits', conversions);
  document := jsonb_build_object('kind', 'quote', 'status', 'Accepted', 'date', today, 'place', '27',
    'taxMode', 'exclusive', 'party', jsonb_build_object('id', customer), 'lines', jsonb_build_array(line));
  perform public.billing_save_document(org, quote_id, document);
  assert (select quantity from public.billing_stock where product_id = onion) = 50, 'A quotation changed stock';

  sale_lines := jsonb_build_array(line || '{"id":"sale-line","sourceLineId":"quote-line"}');
  sold := public.billing_save_document(org, sale_id, document || jsonb_build_object('kind', 'sale', 'status', 'Completed', 'sourceId', quote_id, 'lines', sale_lines));
  assert sold->'lines'->0->>'unit' = 'pcs' and sold->'lines'->0->>'baseUnit' = 'kg';
  assert (select quantity from public.billing_stock where product_id = onion) = 38, '100 pcs should deduct 12 kg';

  update public.billing_products set data = data || '{"description":"Red onions, graded"}' where id = onion;
  invoice_lines := jsonb_build_array((sale_lines->0) || '{"id":"invoice-line","sourceLineId":"sale-line"}');
  invoiced := public.billing_save_document(org, invoice_id, document || jsonb_build_object('kind', 'invoice', 'status', 'Unpaid', 'sourceId', sale_id, 'lines', invoice_lines));
  assert invoiced->'lines'->0->>'description' is not distinct from 'Loose red onions', 'Invoice lost the original item description';
  assert (select quantity from public.billing_stock where product_id = onion) = 38, 'Sale to invoice conversion moved stock twice';

  purchase_lines := jsonb_build_array(line || '{"id":"purchase-line","quantity":50}');
  purchase := document || jsonb_build_object('kind', 'purchase', 'status', 'Unpaid', 'reference', 'ON-50', 'party', jsonb_build_object('id', supplier),
    'lines', purchase_lines);
  perform public.billing_save_document(org, purchase_id, purchase);
  assert (select quantity from public.billing_stock where product_id = onion) = 44, '50 pcs should add 6 kg';

  update public.billing_products set data = data || '{"alternateUnits":[{"unit":"pcs","factor":0.15},{"unit":"g","factor":0.001}]}' where id = onion;
  credited := public.billing_save_document(org, sales_return_id, document || jsonb_build_object('kind', 'salesReturn', 'status', 'Recorded',
    'sourceId', invoice_id, 'lines', jsonb_build_array((invoice_lines->0) || '{"id":"return-line","sourceLineId":"invoice-line","quantity":10}')));
  assert credited->'lines'->0->'unitFactor' = '0.12'::jsonb;
  assert credited->'lines'->0->>'description' is not distinct from 'Loose red onions', 'Return lost the original item description';
  assert (select quantity from public.billing_stock where product_id = onion) = 45.2, 'Return used the latest factor instead of the invoice factor';

  begin
    perform public.billing_save_document(org, invoice_id,
      jsonb_set(invoiced, '{lines,0,description}', to_jsonb(repeat('x', 1001))), (invoiced->>'revision')::integer);
    raise exception 'Accepted an overlong invoice description';
  exception when raise_exception then
    if sqlerrm not like 'Keep each item description%' then raise; end if;
  end;
  invoiced := public.billing_save_document(org, invoice_id,
    jsonb_set(invoiced, '{lines,0,description}', '"Red onions for catering"'), (invoiced->>'revision')::integer);
  assert invoiced->'lines'->0->>'description' is not distinct from 'Red onions for catering', 'Could not edit the invoice description after a return';
  assert invoiced->'lines'->0->>'sourceLineId' = 'sale-line', 'Editing the invoice lost its source line';
  credited := public.billing_save_document(org, sales_return_id, credited || '{"notes":"Return memo"}', (credited->>'revision')::integer);
  assert credited->'lines'->0->>'description' is not distinct from 'Loose red onions', 'Editing the return replaced its saved description';
  assert (select quantity from public.billing_stock where product_id = onion) = 45.2, 'Editing the description changed stock';
  begin
    perform public.billing_save_document(org, invoice_id,
      jsonb_set(invoiced, '{lines,0,price}', '13'), (invoiced->>'revision')::integer);
    raise exception 'Accepted a rate change after a linked return';
  exception when raise_exception then
    if sqlerrm not like 'Keep the rates, tax settings, and quantities used in linked returns.%' then raise; end if;
  end;
  credited := public.billing_save_document(org, gen_random_uuid(), document || jsonb_build_object('kind', 'salesReturn', 'status', 'Draft',
    'sourceId', invoice_id, 'lines', jsonb_build_array((invoice_lines->0) || '{"id":"draft-return-line","sourceLineId":"invoice-line","quantity":1}')));
  assert credited->'lines'->0->>'description' is not distinct from 'Red onions for catering', 'A new return used an obsolete description';
  perform public.billing_save_document(org, gen_random_uuid(), purchase || jsonb_build_object('kind', 'purchaseReturn', 'status', 'Recorded',
    'sourceId', purchase_id, 'lines', jsonb_build_array((purchase_lines->0) || '{"id":"purchase-return","sourceLineId":"purchase-line","quantity":10}')));
  assert (select quantity from public.billing_stock where product_id = onion) = 44, 'A purchase return should deduct its original weight';

  begin
    perform public.billing_save_document(org, gen_random_uuid(), document);
    raise exception 'Accepted an out-of-date conversion for a new document';
  exception when raise_exception then
    if sqlerrm not like 'The billing unit or conversion for Onions does not match%' then raise; end if;
  end;
  begin
    perform public.billing_save_document(org, gen_random_uuid(), document || jsonb_build_object('lines',
      jsonb_build_array(line || '{"productId":"","unit":"free-text"}')));
    raise exception 'Accepted a free-text billing unit on a new custom line';
  exception when raise_exception then
    if sqlerrm not like 'Choose a unit from the list for Onions.%' then raise; end if;
  end;

  perform public.billing_save_document(org, gen_random_uuid(), document || jsonb_build_object('kind', 'invoice', 'status', 'Unpaid',
    'lines', jsonb_build_array(line || '{"unit":"g","unitFactor":0.001,"quantity":500,"price":0.10}')));
  assert (select quantity from public.billing_stock where product_id = onion) = 43.5, '500 g should deduct half a kilogram';
end
$$;
rollback;
