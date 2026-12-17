-- Keep existing products readable until their next edit adds a description.
alter table public.billing_products
  add constraint billing_products_description_required check (
    jsonb_typeof(data->'description') is not distinct from 'string'
    and char_length(data->>'description') <= 1000
    and (data->>'description') ~ '[^[:space:]]'
  ) not valid;
