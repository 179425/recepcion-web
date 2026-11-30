-- ============================================================
-- SeArys Recepción — ICO (impuesto al consumo) en valor, no en porcentaje
-- Ejecútalo UNA vez en el SQL Editor de Supabase. Es seguro repetirlo.
--
-- • products.ico_value guarda el ICO POR UNIDAD en pesos.
-- • complete_reception lo actualiza al confirmar una recepción (igual que IVA y utilidad).
--   Es la misma función de supabase-faltantes-devoluciones.sql con una línea más:
--   si ya la ejecutaste, esta la reemplaza sin perder nada.
--
-- Mientras no lo ejecutes, el ICO se calcula y suma en la recepción, pero no queda
-- guardado en el producto para la próxima vez.
-- ============================================================

alter table public.products
    add column if not exists ico_value numeric(14,2) not null default 0;

do $$
declare r record;
begin
    for r in select oid::regprocedure as sig from pg_proc
             where proname = 'complete_reception' and pronamespace = 'public'::regnamespace
    loop
        execute 'drop function ' || r.sig;
    end loop;
end $$;

create function public.complete_reception(
    p_invoice_number text,
    p_supplier_id    text,
    p_items          jsonb,
    p_subtotal       numeric,
    p_total_iva      numeric,
    p_total_amount   numeric,                    -- lo que se paga: factura − faltantes − devoluciones
    p_total_items    numeric,                    -- unidades recibidas
    p_returns        jsonb   default '[]'::jsonb,
    p_gross_amount   numeric default null,       -- total de la factura
    p_missing_amount numeric default 0,
    p_returns_amount numeric default 0
) returns jsonb
language plpgsql
as $$
declare
    v_id   text;
    v_item jsonb;
begin
    if exists (select 1 from public.receptions
               where supplier_id::text = p_supplier_id
                 and lower(invoice_number) = lower(p_invoice_number)) then
        raise exception 'DUPLICATE_INVOICE';
    end if;

    insert into public.receptions
        (invoice_number, supplier_id, items, subtotal, total_iva, total_amount, total_items,
         returns, gross_amount, missing_amount, returns_amount)
    select p_invoice_number, s.id, p_items, p_subtotal, p_total_iva, p_total_amount, p_total_items,
           coalesce(p_returns, '[]'::jsonb), coalesce(p_gross_amount, p_total_amount),
           coalesce(p_missing_amount, 0), coalesce(p_returns_amount, 0)
    from public.suppliers s
    where s.id::text = p_supplier_id
    returning id::text into v_id;

    if v_id is null then
        raise exception 'SUPPLIER_NOT_FOUND';
    end if;

    -- Entra al inventario solo lo recibido (si el ítem no trae received_qty se usa qty, como antes)
    for v_item in select * from jsonb_array_elements(p_items) loop
        update public.products set
            quantity       = quantity + coalesce((v_item->>'received_qty')::numeric,
                                                 (v_item->>'qty')::numeric, 0),
            purchase_price = coalesce((v_item->>'purchase_price')::numeric, purchase_price),
            sale_price     = coalesce((v_item->>'sale_price')::numeric, sale_price),
            has_iva        = coalesce((v_item->>'has_iva')::boolean, has_iva),
            iva_rate       = coalesce((v_item->>'iva_rate')::numeric, iva_rate),
            extra_tax_rate = coalesce((v_item->>'extra_tax_rate')::numeric, extra_tax_rate),
            ico_value      = coalesce((v_item->>'ico_value')::numeric, ico_value),
            profit_rate    = coalesce((v_item->>'profit_rate')::numeric, profit_rate)
        where id::text = v_item->>'product_id';
    end loop;

    -- Devoluciones: salen del inventario (nunca queda en negativo)
    for v_item in select * from jsonb_array_elements(coalesce(p_returns, '[]'::jsonb)) loop
        if coalesce((v_item->>'adjust_stock')::boolean, false) then
            update public.products set
                quantity = greatest(quantity - coalesce((v_item->>'qty')::numeric, 0), 0)
            where id::text = v_item->>'product_id';
        end if;
    end loop;

    return jsonb_build_object('reception_id', v_id);
end;
$$;

grant execute on function public.complete_reception(
    text, text, jsonb, numeric, numeric, numeric, numeric, jsonb, numeric, numeric, numeric
) to anon, authenticated;
