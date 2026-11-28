-- ============================================================
-- Códigos de producto
--   1) Código interno consecutivo (automático al crear el producto)
--   2) Códigos relacionados: caja, display, paquete, otro
-- Ejecutar una vez en el SQL Editor de Supabase. Es seguro repetirlo.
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
