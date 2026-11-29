-- ============================================================
-- SeArys Recepción — faltantes/dañados y devoluciones en la factura
-- Ejecútalo UNA vez en el SQL Editor de Supabase. Es seguro repetirlo.
--
-- Qué cambia:
--   • receptions guarda cuánto se facturó, cuánto se descontó por
--     faltantes/dañados y cuánto por devoluciones (total_amount pasa a ser
--     lo que realmente se paga).
--   • complete_reception suma al stock solo lo RECIBIDO (facturado − faltante)
--     y, si la devolución lo pide, descuenta del stock lo devuelto.
--
-- Mientras no lo ejecutes, la app sigue funcionando como antes, pero no
-- dejará confirmar recepciones que tengan faltantes o devoluciones.
-- ============================================================

alter table public.receptions
    add column if not exists gross_amount   numeric(14,2),                    -- total de la factura, tal cual
    add column if not exists missing_amount numeric(14,2) not null default 0, -- descuento por faltantes/dañados
    add column if not exists returns_amount numeric(14,2) not null default 0, -- descuento por devoluciones
    add column if not exists returns        jsonb         not null default '[]'::jsonb;

-- Se reemplaza la función (se borran las versiones anteriores para no dejar dos con el mismo nombre)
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
