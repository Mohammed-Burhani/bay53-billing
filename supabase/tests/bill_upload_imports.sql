-- Use an isolated migrated database. All fixture writes roll back.
begin;
insert into auth.users(id) values ('34337af1-76ed-4837-8ddc-585552ec3c8e'), ('84e328cb-d5e5-4a09-83e1-23f258b04c53');
set local role authenticated;
select set_config('request.jwt.claim.sub', '34337af1-76ed-4837-8ddc-585552ec3c8e', true);

do $$
declare
  actor uuid := auth.uid();
  org uuid := '190e25bf-a9d5-4a62-9955-b8f440ee2e20';
  party_id uuid := gen_random_uuid();
  item_id uuid := gen_random_uuid();
  bill_id uuid := gen_random_uuid();
  other_bill uuid := gen_random_uuid();
  failed_bill uuid := gen_random_uuid();
  final_bill uuid := gen_random_uuid();
  failed_party uuid := gen_random_uuid();
  purchase_id uuid := gen_random_uuid();
  return_id uuid := gen_random_uuid();
  supplier_id uuid := gen_random_uuid();
  first_record jsonb;
  second_record jsonb;
  new_party jsonb;
  new_product jsonb;
  party jsonb;
  item jsonb;
  bill jsonb;
  line jsonb;
  request jsonb;
  duplicate jsonb;
  shortage jsonb;
  hint_value text;
  detail_value text;
  company jsonb;
  supplier jsonb;
  purchase_record jsonb;
  purchase_request jsonb;
  return_request jsonb;
begin
  perform public.billing_create_organization('Bill upload test', '27', org);
  select profile into company from public.billing_organizations where id = org;
  party := jsonb_build_object('id', party_id, 'role', 'customer', 'name', 'JBM AUTO LTD', 'state', '27',
    'address', 'MIDC Pune 411019', 'shippingAddress', '', 'gstin', '', 'phone', '', 'email', '');
  insert into public.billing_parties (organization_id, id, data) values (org, party_id, party);
  item := jsonb_build_object('id', item_id, 'name', 'TINNER', 'description', 'Industrial thinner', 'sku', 'TIN-20', 'hsn', '3814',
    'unit', 'l', 'price', 115, 'gst', 18, 'alternateUnits', '[]'::jsonb, 'classifications', '{}'::jsonb);
  insert into public.billing_products (organization_id, id, data) values (org, item_id, item);
  assert public.billing_bill_candidates(org, 'customer', 'JBM AUTO, LTD.', '', '[{"name":"tinner","sku":"tin20"}]')#>>'{products,0,0,id}' = item_id::text;
  assert public.billing_bill_candidates(org, 'customer', 'JBM AUTO, LTD.', '', '[]')#>>'{parties,0,id}' = party_id::text;
  line := jsonb_build_object('id', gen_random_uuid(), 'productId', item_id, 'name', 'TINNER', 'description', 'Printed line description',
    'hsn', '3814', 'sku', 'TIN-20', 'unit', 'l', 'baseUnit', 'l', 'basePrice', 115, 'unitFactor', 1, 'alternateUnits', '[]'::jsonb,
    'classifications', '{}'::jsonb, 'quantity', 20, 'price', 115, 'discount', 0, 'gst', 18);
  bill := jsonb_build_object('id', bill_id, 'kind', 'invoice', 'status', 'Paid', 'date', '2023-03-22', 'place', '27',
    'taxMode', 'exclusive', 'reference', 'TC/2022-23/68309', 'notes', '', 'party', party, 'company', company,
    'billingAddress', 'Printed billing address', 'shippingAddress', 'Printed ship-to', 'paymentMode', 'cash', 'paidOn', '2023-03-22',
    'paymentReference', 'CASH-TEST', 'lines', jsonb_build_array(line),
    'billImport', '{"order":"PO-110","roundOff":0,"charges":[]}'::jsonb);
  request := jsonb_build_object('doc', bill, 'newProducts', '[]'::jsonb, 'expectedProducts', jsonb_build_array(item),
    'printed', '{"total":2714,"taxable":2300,"cgst":207,"sgst":207}'::jsonb);

  assert public.billing_bill_import_receipt(org, bill_id) is null;
  first_record := public.billing_import_bill(org, bill_id, actor, request);
  assert first_record->>'number' = 'INV-1001';
  assert first_record->>'reference' = 'TC/2022-23/68309';
  assert first_record#>>'{party,id}' = party_id::text;
  assert first_record#>>'{lines,0,productId}' = item_id::text;
  assert first_record#>>'{lines,0,description}' = 'Printed line description';
  assert first_record->>'shippingAddress' = 'Printed ship-to';
  assert first_record->>'paymentMode' = 'cash' and first_record->>'paidOn' = '2023-03-22';
  assert first_record#>>'{billImport,order}' = 'PO-110';
  assert first_record = public.billing_import_bill(org, bill_id, actor, request);
  assert first_record = public.billing_bill_import_receipt(org, bill_id);
  assert (select count(*) from public.billing_stock_changes where product_id = item_id and document_id = bill_id) = 0;
  assert public.billing_document_page(org, array['invoice'], 'PO-110')#>>'{rows,0,id}' = bill_id::text;
  duplicate := public.billing_bill_import_duplicate(org, 'invoice', party_id, '2023-03-30', 'tc/2022-23/68309', other_bill);
  assert duplicate->>'id' = bill_id::text;

  begin
    perform public.billing_import_bill(org, other_bill, actor, jsonb_set(request, '{doc,id}', to_jsonb(other_bill)));
    raise exception 'Accepted duplicate reference';
  exception when unique_violation then
    get stacked diagnostics hint_value = pg_exception_hint, detail_value = pg_exception_detail;
    assert hint_value = 'bay53_import_duplicate' and detail_value::jsonb->>'id' = bill_id::text;
  end;

  new_party := party || jsonb_build_object('id', failed_party, 'name', 'Approved new customer');
  new_product := item || jsonb_build_object('id', gen_random_uuid(), 'sku', 'TIN-NEW', 'name', 'Approved new product');
  begin
    perform public.billing_import_bill(org, failed_bill, actor, jsonb_build_object(
      'doc', bill - 'paidOn' - 'paymentMode' - 'paymentReference' || jsonb_build_object('id', failed_bill, 'party', new_party,
        'status', 'Unpaid', 'reference', 'FAILED', 'lines', jsonb_build_array(line || jsonb_build_object(
          'productId', new_product->>'id', 'sku', 'TIN-NEW'))),
      'newParty', new_party, 'newProducts', jsonb_build_array(new_product),
      'expectedProducts', '[]'::jsonb, 'printed', '{"total":1}'::jsonb));
    raise exception 'Accepted an unreconciled bill';
  exception when raise_exception then
    if sqlerrm not like '%calculation differs%' then raise; end if;
  end;
  assert not exists (select from public.billing_parties where id = failed_party);
  assert not exists (select from public.billing_products where id::text = new_product->>'id');
  assert not exists (select from public.billing_documents where id = failed_bill);

  request := jsonb_build_object(
    'doc', bill - 'paidOn' - 'paymentMode' - 'paymentReference' || jsonb_build_object('id', final_bill, 'party', new_party,
      'status', 'Unpaid', 'reference', 'FINAL', 'lines', jsonb_build_array(line || jsonb_build_object(
        'productId', new_product->>'id', 'sku', 'TIN-NEW')),
      'billImport', '{"order":"PO-222","roundOff":-0.50,"charges":[{"name":"Freight","amount":50,"gst":5,"hsn":"9965"}]}'::jsonb),
    'newParty', new_party, 'newProducts', jsonb_build_array(new_product),
    'expectedProducts', '[]'::jsonb, 'printed', '{"total":2766,"taxable":2350,"cgst":208.25,"sgst":208.25}'::jsonb);
  second_record := public.billing_import_bill(org, final_bill, actor, request);
  assert second_record->>'number' = 'INV-1002', 'An aborted import consumed a document number';
  assert second_record#>>'{billImport,roundOff}' = '-0.50';
  assert not (second_record ? 'paidOn');
  assert not exists (select from public.billing_stock where product_id = item_id);

  new_party := new_party || jsonb_build_object('id', gen_random_uuid());
  new_product := new_product || jsonb_build_object('id', gen_random_uuid());
  request := request || jsonb_build_object('newParty', new_party, 'newProducts', jsonb_build_array(new_product),
    'doc', (request->'doc') || jsonb_build_object('id', other_bill, 'party', new_party, 'reference', 'ANOTHER',
      'lines', jsonb_build_array(line || jsonb_build_object('productId', new_product->>'id', 'sku', 'TIN-NEW'))));
  assert public.billing_import_bill(org, other_bill, actor, request)#>>'{party,id}' = failed_party::text;
  assert (select count(*) from public.billing_products where organization_id = org) = 2;
  assert (select count(*) from public.billing_parties where organization_id = org) = 2;

  second_record := public.billing_save_document(org, bill_id, first_record || '{"status":"Void"}', 1);
  assert second_record#>>'{billImport,order}' = 'PO-110' and not (second_record ? 'paymentMode');
  perform public.billing_count_stock(org, item_id, 10, 0, gen_random_uuid(), 'Count before new invoices');
  request := jsonb_build_object('doc', bill - 'paidOn' - 'paymentMode' - 'paymentReference' || jsonb_build_object(
      'id', failed_bill, 'date', (now() at time zone 'Asia/Kolkata')::date, 'status', 'Unpaid', 'reference', 'RETRY'), 'newProducts', '[]'::jsonb,
      'expectedProducts', jsonb_build_array(item), 'printed', '{"total":2714}'::jsonb);
  begin
    perform public.billing_import_bill(org, failed_bill, actor, request);
    raise exception 'Accepted shortage without approval';
  exception when raise_exception then
    get stacked diagnostics hint_value = pg_exception_hint, detail_value = pg_exception_detail;
    assert hint_value = 'bay53_stock_shortage';
    shortage := detail_value::jsonb;
  end;
  assert public.billing_import_bill(org, failed_bill, actor, request, shortage)->>'number' = 'INV-1004';
  assert public.billing_import_bill(org, failed_bill, actor, request, shortage)->>'number' = 'INV-1004';
  assert (select quantity from public.billing_stock where product_id = item_id) = -10;
  assert (select count(*) from public.billing_stock_changes where product_id = item_id and document_id = failed_bill) = 1;
  second_record := public.billing_bill_import_receipt(org, failed_bill);
  perform public.billing_save_document(org, failed_bill, second_record || '{"status":"Void"}', 1);
  assert (select quantity from public.billing_stock where product_id = item_id) = 10;

  supplier := party || jsonb_build_object('id', supplier_id, 'role', 'supplier', 'name', 'Upload supplier');
  insert into public.billing_parties (organization_id, id, data) values (org, supplier_id, supplier);
  purchase_request := request || jsonb_build_object('doc', (request->'doc') ||
    jsonb_build_object('id', purchase_id, 'kind', 'purchase', 'party', supplier, 'reference', 'SUP / 0001'));
  purchase_record := public.billing_import_bill(org, purchase_id, actor, purchase_request);
  assert purchase_record->>'number' = 'PUR-1001';
  assert (select quantity from public.billing_stock where product_id = item_id) = 30;
  begin
    perform public.billing_import_bill(org, return_id, actor, purchase_request || jsonb_build_object(
      'doc', purchase_request->'doc' || jsonb_build_object('id', return_id, 'reference', 'sup / 0001')));
    raise exception 'Accepted a duplicate supplier reference';
  exception when unique_violation then
    get stacked diagnostics hint_value = pg_exception_hint;
    assert hint_value = 'bay53_import_duplicate';
  end;
  return_request := purchase_request || jsonb_build_object('sourceRevision', 1, 'printed', '{"total":271.40}'::jsonb,
    'doc', purchase_request->'doc' || jsonb_build_object('id', return_id, 'kind', 'purchaseReturn', 'status', 'Recorded',
      'reference', 'RTN / 0001', 'sourceId', purchase_id, 'lines', jsonb_build_array(purchase_record->'lines'->0 ||
        jsonb_build_object('id', gen_random_uuid(), 'quantity', 2, 'sourceLineId', purchase_record#>>'{lines,0,id}'))));
  begin
    perform public.billing_import_bill(org, return_id, actor, return_request || '{"sourceRevision":99}');
    raise exception 'Accepted a changed source';
  exception when raise_exception then
    if sqlerrm not like '%linked document or its lines changed%' then raise; end if;
  end;
  assert public.billing_import_bill(org, return_id, actor, return_request)->>'sourceNumber' = 'PUR-1001';
  assert (select quantity from public.billing_stock where product_id = item_id) = 28;
end
$$;

select set_config('request.jwt.claim.sub', '84e328cb-d5e5-4a09-83e1-23f258b04c53', true);
do $$
declare
  other_org uuid := '190e25bf-a9d5-4a62-9955-b8f440ee2e20';
begin
  assert public.billing_bill_candidates(other_org, 'customer', 'JBM AUTO LTD', '', '[]')->'parties' = '[]'::jsonb;
  begin
    perform public.billing_import_bill(other_org, gen_random_uuid(), auth.uid(), '{}'::jsonb);
    raise exception 'Accepted an import into another organization';
  exception when insufficient_privilege then null;
  end;
end
$$;
rollback;
