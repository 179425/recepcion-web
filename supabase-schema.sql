-- ============================================================
-- SeArys Recepción — esquema completo para Supabase
-- Pégalo en SQL Editor y ejecútalo. Es seguro repetirlo (idempotente).
-- ============================================================

create extension if not exists pgcrypto;   -- gen_random_uuid()

-- ── Proveedores ─────────────────────────────────────────────
create table if not exists public.suppliers (
    id             uuid primary key default gen_random_uuid(),
    name           text not null,              -- nombre de la empresa
    nit            text,
    contact_phone  text,
    email          text,
    created_at     timestamptz not null default now()
);
-- Si la tabla ya existía sin estas columnas:
alter table public.suppliers
    add column if not exists nit   text,
    add column if not exists email text;

-- Índices normales (no únicos): tus datos actuales pueden tener repetidos.
-- La app ya evita duplicados al crear proveedores y productos.
create index if not exists suppliers_name_idx on public.suppliers (lower(name));
create index if not exists suppliers_nit_idx  on public.suppliers (nit);

-- ── Productos ───────────────────────────────────────────────
create table if not exists public.products (
    id              uuid primary key default gen_random_uuid(),
    name            text not null,
    barcode         text,
    purchase_price  numeric(14,2) not null default 0,
    sale_price      numeric(14,2) not null default 0,
    quantity        numeric(14,2) not null default 0,   -- stock
    has_iva         boolean       not null default false,
    iva_rate        numeric(6,2)  not null default 0,
    extra_tax_rate  numeric(6,2)  not null default 0,
    profit_rate     numeric(8,2)  not null default 0,
    created_at      timestamptz   not null default now()
);
alter table public.products
    add column if not exists iva_rate       numeric(6,2) not null default 0,
    add column if not exists extra_tax_rate numeric(6,2) not null default 0,
    add column if not exists profit_rate    numeric(8,2) not null default 0;

create index if not exists products_barcode_idx on public.products (barcode);
create index if not exists products_name_idx on public.products (lower(name));

-- ── Recepciones ─────────────────────────────────────────────
create table if not exists public.receptions (
    id              uuid primary key default gen_random_uuid(),
    invoice_number  text not null,
    supplier_id     uuid not null references public.suppliers(id),
    items           jsonb not null default '[]'::jsonb,   -- detalle de productos
    total_items     numeric(14,2) not null default 0,
    subtotal        numeric(14,2) not null default 0,
    total_iva       numeric(14,2) not null default 0,
    total_amount    numeric(14,2) not null default 0,
    created_at      timestamptz   not null default now()
);

-- La función complete_reception impide registrar dos veces la misma factura del proveedor
create index if not exists receptions_invoice_idx
    on public.receptions (supplier_id, lower(invoice_number));
create index if not exists receptions_created_idx
    on public.receptions (created_at desc);

-- ── Función atómica: registra la recepción y suma el stock ──
-- Independiente del tipo de id (uuid o número) que tengan tus tablas.
-- Primero se borran versiones anteriores para que no queden dos con el mismo nombre.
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
    p_total_amount   numeric,
    p_total_items    numeric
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
        (invoice_number, supplier_id, items, subtotal, total_iva, total_amount, total_items)
    select p_invoice_number, s.id, p_items, p_subtotal, p_total_iva, p_total_amount, p_total_items
    from public.suppliers s
    where s.id::text = p_supplier_id
    returning id::text into v_id;

    if v_id is null then
        raise exception 'SUPPLIER_NOT_FOUND';
    end if;

    for v_item in select * from jsonb_array_elements(p_items) loop
        update public.products set
            quantity       = quantity + coalesce((v_item->>'qty')::numeric, 0),
            purchase_price = coalesce((v_item->>'purchase_price')::numeric, purchase_price),
            sale_price     = coalesce((v_item->>'sale_price')::numeric, sale_price),
            has_iva        = coalesce((v_item->>'has_iva')::boolean, has_iva),
            iva_rate       = coalesce((v_item->>'iva_rate')::numeric, iva_rate),
            extra_tax_rate = coalesce((v_item->>'extra_tax_rate')::numeric, extra_tax_rate),
            profit_rate    = coalesce((v_item->>'profit_rate')::numeric, profit_rate)
        where id::text = v_item->>'product_id';
    end loop;

    return jsonb_build_object('reception_id', v_id);
end;
$$;

-- ── Seguridad (RLS) ─────────────────────────────────────────
-- La app usa la clave "anon" sin inicio de sesión, así que estas políticas
-- dan acceso total a quien tenga esa clave. Para algo más estricto, activa
-- Supabase Auth y cambia "to anon" por "to authenticated".
alter table public.suppliers  enable row level security;
alter table public.products   enable row level security;
alter table public.receptions enable row level security;

drop policy if exists suppliers_all  on public.suppliers;
drop policy if exists products_all   on public.products;
drop policy if exists receptions_all on public.receptions;

create policy suppliers_all  on public.suppliers  for all to anon, authenticated using (true) with check (true);
create policy products_all   on public.products   for all to anon, authenticated using (true) with check (true);
create policy receptions_all on public.receptions for all to anon, authenticated using (true) with check (true);

grant execute on function public.complete_reception(text, text, jsonb, numeric, numeric, numeric, numeric)
    to anon, authenticated;

-- ── Opcional: ver los códigos de barras repetidos que ya tienes ──
-- select barcode, count(*), array_agg(name) from public.products
-- where barcode is not null and barcode <> ''
-- group by barcode having count(*) > 1;

-- ============================================================
-- Códigos de producto (consecutivo interno + caja/display/paquete)
-- ============================================================

-- ── 1) Código interno consecutivo ───────────────────────────
create sequence if not exists public.products_internal_code_seq;

alter table public.products
    add column if not exists internal_code bigint;

-- Numera los productos que ya existen (por orden físico de inserción),
-- continuando después del mayor código que ya haya.
with base as (
    select coalesce(max(internal_code), 0) as mx from public.products
),
ordered as (
    select p.id, row_number() over (order by p.ctid) as rn
    from public.products p
    where p.internal_code is null
)
update public.products p
   set internal_code = (select mx from base) + o.rn
  from ordered o
 where p.id = o.id;

-- La secuencia sigue desde el último número usado
select setval('public.products_internal_code_seq',
              greatest(coalesce((select max(internal_code) from public.products), 0), 1),
              (select count(*) > 0 from public.products));

-- Cada producto nuevo toma el siguiente número automáticamente
alter table public.products
    alter column internal_code set default nextval('public.products_internal_code_seq');
alter sequence public.products_internal_code_seq owned by public.products.internal_code;

create unique index if not exists products_internal_code_uq
    on public.products (internal_code);

-- ── 2) Códigos relacionados (caja, display, paquete…) ───────
-- El código de barras que ya existe en products.barcode pasa a ser el "código de unidad".
-- Aquí van los demás, cada uno con las unidades que contiene (ej. caja = 24).
-- La columna product_id toma el mismo tipo que products.id (uuid o numérico).
do $$
declare t text;
begin
    select format_type(a.atttypid, a.atttypmod) into t
      from pg_attribute a
     where a.attrelid = 'public.products'::regclass
       and a.attname = 'id' and not a.attisdropped;

    if to_regclass('public.product_codes') is null then
        execute format($f$
            create table public.product_codes (
                id          uuid primary key default gen_random_uuid(),
                product_id  %s not null references public.products(id) on delete cascade,
                kind        text not null default 'caja'
                            check (kind in ('caja','display','paquete','unidad','otro')),
                code        text not null,
                units       integer not null default 1 check (units >= 1),
                created_at  timestamptz not null default now()
            )$f$, t);
    end if;
end $$;

-- Precio de venta de la presentación (ej. caja de 12 = $13.000 en vez de 12 × $1.300).
-- Si queda vacío, se vende a: unidades × precio de la unidad.
alter table public.product_codes add column if not exists price numeric(14,2) check (price is null or price >= 0);

create unique index if not exists product_codes_code_uq on public.product_codes (lower(code));
create index        if not exists product_codes_product_idx on public.product_codes (product_id);

alter table public.product_codes enable row level security;
drop policy if exists product_codes_all on public.product_codes;
create policy product_codes_all on public.product_codes
    for all to anon, authenticated using (true) with check (true);
