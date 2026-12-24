-- Run on an isolated migrated database. Fixture records are rolled back.
begin;
insert into auth.users(id) values ('607042c9-447c-4cad-ba5c-a9f67dd5aaae');
set local role authenticated;
select set_config('request.jwt.claim.sub', '607042c9-447c-4cad-ba5c-a9f67dd5aaae', true);

do $$
declare
  org uuid := gen_random_uuid();
  customer uuid := gen_random_uuid();
  invoice_id uuid := gen_random_uuid();
  today date := (now() at time zone 'Asia/Kolkata')::date;
  draft jsonb;
  invoice jsonb;
  paid jsonb;
  payment jsonb;
begin
  perform public.billing_create_organization('Ledger test', '27', org);
  insert into public.billing_parties values (org, customer, jsonb_build_object(
    'id', customer, 'role', 'customer', 'name', 'Ledger customer', 'state', '27'));
  draft := jsonb_build_object(
    'kind', 'invoice', 'status', 'Unpaid', 'date', today - 5, 'place', '27', 'taxMode', 'exclusive',
    'party', jsonb_build_object('id', customer), 'lines', jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'name', 'Consulting', 'unit', 'service', 'quantity', 1, 'price', 150, 'discount', 0, 'gst', 0)));
  invoice := public.billing_save_document(org, invoice_id, draft);
  assert not (invoice ? 'paidOn');
  begin
    perform public.billing_save_document(org, invoice_id, invoice || jsonb_build_object('status', 'Paid', 'paidOn', today), 1);
    raise exception 'Accepted a paid invoice without a payment mode';
  exception when raise_exception then
    if sqlerrm not like 'Choose Cash%' then raise; end if;
  end;
  begin
    perform public.billing_save_document(org, invoice_id, invoice || '{"status":"Paid","paymentMode":"cash"}', 1);
    raise exception 'Accepted a paid invoice without a payment date';
  exception when raise_exception then
    if sqlerrm not like 'Enter the payment date.%' then raise; end if;
  end;
  begin
    perform public.billing_save_document(org, invoice_id, invoice || jsonb_build_object('status', 'Paid', 'paymentMode', 'card', 'paidOn', today), 1);
    raise exception 'Accepted an unsupported payment mode';
  exception when raise_exception then
    if sqlerrm not like 'Choose Cash%' then raise; end if;
  end;
  begin
    perform public.billing_save_document(org, invoice_id, invoice || jsonb_build_object('status', 'Paid', 'paymentMode', 'bank', 'paidOn', today - 6), 1);
    raise exception 'Accepted a payment before the bill date';
  exception when raise_exception then
    if sqlerrm not like 'Payment date must%' then raise; end if;
  end;
  payment := invoice || jsonb_build_object('status', 'Paid', 'paymentMode', 'upi', 'paidOn', today, 'paymentReference', '  UPI-123  ');
  paid := public.billing_save_document(org, invoice_id, payment, 1);
  assert (paid->>'paidOn')::date = today;
  assert paid->>'paymentMode' is not distinct from 'upi';
  assert paid->>'paymentReference' is not distinct from 'UPI-123';
  assert public.billing_save_document(org, invoice_id, payment, 1) = paid;
  paid := public.billing_save_document(org, invoice_id, paid || jsonb_build_object('paidOn', today - 2), 2);
  assert (paid->>'paidOn')::date = today - 2;
  paid := public.billing_save_document(org, invoice_id, (paid - 'paidOn' - 'paymentMode' - 'paymentReference') || '{"notes":"Edit memo"}', 3);
  assert (paid->>'paidOn')::date = today - 2;
  assert paid->>'paymentMode' is not distinct from 'upi' and paid->>'paymentReference' is not distinct from 'UPI-123';
  paid := public.billing_save_document(org, invoice_id, paid || '{"paymentReference":""}', 4);
  assert not (paid ? 'paymentReference');
  invoice := public.billing_save_document(org, invoice_id, paid || '{"status":"Unpaid"}', 5);
  assert not (invoice ?| array['paidOn', 'paymentMode', 'paymentReference']);
  paid := public.billing_save_document(org, gen_random_uuid(), draft || jsonb_build_object('status', 'Paid', 'paymentMode', 'cheque', 'paidOn', today));
  assert paid->>'paymentMode' is not distinct from 'cheque' and not (paid ? 'paymentReference');
end
$$;
rollback;
