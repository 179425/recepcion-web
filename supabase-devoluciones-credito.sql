-- ============================================================
-- SeArys Recepción — destino de las devoluciones (contado / crédito)
-- Ejecútalo UNA vez en el SQL Editor de Supabase. Es seguro repetirlo.
--
-- Es AUTOSUFICIENTE: incluye lo de faltantes/devoluciones y el ICO, así que basta con
-- ejecutar este archivo (reemplaza complete_reception por la versión completa).
--
-- Qué agrega:
--   • suppliers.payment_terms  → 'contado' o 'credito' (cómo se le paga a cada proveedor).
--   • supplier_credits         → libro de saldos:
--        saldo    = devolución que queda como SALDO A FAVOR con el proveedor (contado)
--        factura  = devolución que baja el valor de una FACTURA ya registrada (crédito)
--        aplicado = saldo a favor que se usó para pagar una factura (valor negativo)
--   • receptions.credit_applied → cuánto saldo a favor se usó en esa factura.
--   • register_returns()       → registra devoluciones sin necesidad de una factura nueva.
-- ============================================================

alter table public.suppliers
    add column if not exists payment_terms text not null default 'contado';

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'suppliers_payment_terms_chk') then
        alter table public.suppliers
            add constraint suppliers_payment_terms_chk check (payment_terms in ('contado', 'credito'));
    end if;
end $$;

alter table public.receptions
    add column if not exists credit_applied numeric(14,2) not null default 0,
    -- ya incluidas en supabase-faltantes-devoluciones.sql (aquí por si no se ejecutó)
    add column if not exists gross_amount   numeric(14,2),
    add column if not exists missing_amount numeric(14,2) not null default 0,
    add column if not exists returns_amount numeric(14,2) not null default 0,
    add column if not exists returns        jsonb         not null default '[]'::jsonb;

-- ya incluida en supabase-ico.sql (aquí por si no se ejecutó)
alter table public.products
    add column if not exists ico_value numeric(14,2) not null default 0;

-- ── Libro de saldos ─────────────────────────────────────────
-- Las columnas de referencia toman el mismo tipo que suppliers.id / receptions.id (uuid o numérico).
do $$
declare ts text; tr text;
begin
    select format_type(a.atttypid, a.atttypmod) into ts
      from pg_attribute a
     where a.attrelid = 'public.suppliers'::regclass and a.attname = 'id' and not a.attisdropped;
    select format_type(a.atttypid, a.atttypmod) into tr
      from pg_attribute a
     where a.attrelid = 'public.receptions'::regclass and a.attname = 'id' and not a.attisdropped;

    if to_regclass('public.supplier_credits') is null then
        execute format($f$
            create table public.supplier_credits (
                id                  uuid primary key default gen_random_uuid(),
                supplier_id         %s not null references public.suppliers(id) on delete cascade,
                reception_id        %s references public.receptions(id) on delete set null,  -- factura afectada
                source_reception_id %s references public.receptions(id) on delete set null,  -- recepción donde se hizo
                kind                text not null check (kind in ('saldo', 'factura', 'aplicado')),
                amount              numeric(14,2) not null,
                items               jsonb not null default '[]'::jsonb,
                note                text,
                created_at          timestamptz not null default now()
            )$f$, ts, tr, tr);
    end if;
end $$;

create index if not exists supplier_credits_supplier_idx  on public.supplier_credits (supplier_id, kind);
create index if not exists supplier_credits_reception_idx on public.supplier_credits (reception_id);

alter table public.supplier_credits enable row level security;
drop policy if exists supplier_credits_all on public.supplier_credits;
create policy supplier_credits_all on public.supplier_credits
    for all to anon, authenticated using (true) with check (true);

-- ── Aplica las líneas de devolución: stock + libro de saldos ─
-- Cada línea trae: product_id, qty, amount, adjust_stock y su destino:
--   dest = 'esta'    → se descontó de la misma factura (no genera saldo)
--   dest = 'saldo'   → queda a favor del proveedor dest_supplier_id
--   dest = 'factura' → baja el valor de la factura dest_reception_id
create or replace function public.apply_return_lines(p_returns jsonb, p_source text default null)
returns void
language plpgsql
as $$
declare
    v jsonb;
    g record;
begin
    -- Sale del inventario lo que se marcó (nunca queda en negativo)
    for v in select * from jsonb_array_elements(coalesce(p_returns, '[]'::jsonb)) loop
        if coalesce((v->>'adjust_stock')::boolean, false) then
            update public.products set
                quantity = greatest(quantity - coalesce((v->>'qty')::numeric, 0), 0)
            where id::text = v->>'product_id';
        end if;
    end loop;

    -- Una fila del libro por cada (tipo, proveedor, factura)
    for g in
        select r->>'dest'                              as dest,
               r->>'dest_supplier_id'                  as sup,
               nullif(r->>'dest_reception_id', '')     as rec,
               sum(coalesce((r->>'amount')::numeric, 0)) as amount,
               jsonb_agg(r)                            as items
        from jsonb_array_elements(coalesce(p_returns, '[]'::jsonb)) r
        where r->>'dest' in ('saldo', 'factura')
        group by 1, 2, 3
    loop
        if g.amount <= 0 then continue; end if;

        if g.dest = 'factura' and (g.rec is null or
           not exists (select 1 from public.receptions where id::text = g.rec)) then
            raise exception 'INVOICE_NOT_FOUND';
        end if;

        insert into public.supplier_credits (supplier_id, reception_id, source_reception_id, kind, amount, items)
        select s.id, rc.id, src.id, g.dest, g.amount, g.items
        from public.suppliers s
        left join public.receptions rc  on rc.id::text  = g.rec
        left join public.receptions src on src.id::text = p_source
        where s.id::text = g.sup;

        if not found then
            raise exception 'SUPPLIER_NOT_FOUND';
        end if;
    end loop;
end;
$$;

-- ── Devoluciones sin factura nueva (saldo a favor o nota contra una factura) ──
create or replace function public.register_returns(p_returns jsonb)
returns jsonb
language plpgsql
as $$
declare v jsonb;
begin
    if p_returns is null or jsonb_array_length(p_returns) = 0 then
        raise exception 'NO_RETURNS';
    end if;
    for v in select * from jsonb_array_elements(p_returns) loop
        if coalesce(v->>'dest', '') not in ('saldo', 'factura') then
            raise exception 'INVALID_DEST';
        end if;
    end loop;

    perform public.apply_return_lines(p_returns, null);
    return jsonb_build_object('count', jsonb_array_length(p_returns));
end;
$$;

-- ── Recepción completa (reemplaza la versión anterior) ──────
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
    p_total_amount   numeric,                    -- lo que se paga: factura − faltantes − devoluciones − saldo aplicado
    p_total_items    numeric,                    -- unidades recibidas
    p_returns        jsonb   default '[]'::jsonb,
    p_gross_amount   numeric default null,       -- total de la factura
    p_missing_amount numeric default 0,
    p_returns_amount numeric default 0,          -- devoluciones descontadas de ESTA factura
    p_credit_applied numeric default 0           -- saldo a favor usado en esta factura
) returns jsonb
language plpgsql
as $$
declare
    v_id   text;
    v_item jsonb;
    v_bal  numeric;
begin
    if exists (select 1 from public.receptions
               where supplier_id::text = p_supplier_id
                 and lower(invoice_number) = lower(p_invoice_number)) then
        raise exception 'DUPLICATE_INVOICE';
    end if;

    -- El saldo a favor que se quiere usar debe existir de verdad
    if coalesce(p_credit_applied, 0) > 0 then
        select coalesce(sum(c.amount), 0) into v_bal
          from public.supplier_credits c
         where c.supplier_id::text = p_supplier_id and c.kind in ('saldo', 'aplicado');
        if v_bal < p_credit_applied then
            raise exception 'INSUFFICIENT_CREDIT';
        end if;
    end if;

    insert into public.receptions
        (invoice_number, supplier_id, items, subtotal, total_iva, total_amount, total_items,
         returns, gross_amount, missing_amount, returns_amount, credit_applied)
    select p_invoice_number, s.id, p_items, p_subtotal, p_total_iva, p_total_amount, p_total_items,
           coalesce(p_returns, '[]'::jsonb), coalesce(p_gross_amount, p_total_amount),
           coalesce(p_missing_amount, 0), coalesce(p_returns_amount, 0), coalesce(p_credit_applied, 0)
    from public.suppliers s
    where s.id::text = p_supplier_id
    returning id::text into v_id;

    if v_id is null then
        raise exception 'SUPPLIER_NOT_FOUND';
    end if;

    if coalesce(p_credit_applied, 0) > 0 then
        insert into public.supplier_credits (supplier_id, reception_id, kind, amount)
        select s.id, r.id, 'aplicado', -p_credit_applied
          from public.suppliers s, public.receptions r
         where s.id::text = p_supplier_id and r.id::text = v_id;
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

    -- Devoluciones: stock y saldos (a favor del proveedor o contra una factura)
    perform public.apply_return_lines(p_returns, v_id);

    return jsonb_build_object('reception_id', v_id);
end;
$$;

grant execute on function public.apply_return_lines(jsonb, text) to anon, authenticated;
grant execute on function public.register_returns(jsonb)         to anon, authenticated;
grant execute on function public.complete_reception(
    text, text, jsonb, numeric, numeric, numeric, numeric, jsonb, numeric, numeric, numeric, numeric
) to anon, authenticated;
