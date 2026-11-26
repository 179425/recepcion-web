-- Ejecutar una vez en el SQL Editor de Supabase antes de usar los nuevos campos
alter table public.suppliers
  add column if not exists nit   text,
  add column if not exists email text;
