// ============================================
// CONFIG.JS - MÓDULO DE CONFIGURACIÓN Y ESTADO
// ============================================
// Exporta el cliente de Supabase y los arrays de estado compartido.
// IMPORTANTE: inventory, suppliers y cart son arrays mutables compartidos.
// Otros módulos los importan y los mutan EN SITIO (push, splice, .length=0)
// porque los bindings ES6 son de solo lectura — nunca hacer array = [].
// ============================================
import { createClient } from '@supabase/supabase-js';

// ── Supabase ────────────────────────────────────────────────────────────────
// La clave "anon" es pública por diseño: la seguridad real depende de las
// políticas RLS configuradas en Supabase.
export const SUPABASE_URL = 'https://megjcvscblwxikirqchw.supabase.co';
export const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im1lZ2pjdnNjYmx3eGlraXJxY2h3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjMzNDE4OTQsImV4cCI6MjA3ODkxNzg5NH0.Kd9ZdnUf5hF92B84vh3RUA00vsR5ohbFjHkqRp645QA';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── Estado global compartido ─────────────────────────────────────────────────
// Mutar siempre en sitio. Ejemplo correcto:
//   inventory.length = 0; inventory.push(...data);  ✅
//   inventory = data;                                ❌ no compila (const)

export const inventory = [];
export const suppliers = [];
export const cart      = [];
export const returns   = [];   // devoluciones al proveedor (vencidos/averiados) que se descuentan de la factura

// A dónde va el valor de las devoluciones de esta operación (una sola para todas las líneas):
//   mode 'esta'    → se descuenta de la factura que se está recibiendo (se paga ahora)
//   mode 'saldo'   → queda como saldo a favor del proveedor (proveedores de contado)
//   mode 'factura' → baja el valor de una factura ya registrada (proveedores a crédito)
const EMPTY_TARGET = () => ({ mode: null, supplierId: null, supplierName: '', terms: 'contado', receptionId: null, invoiceNumber: '' });
export const returnTarget = EMPTY_TARGET();
export function resetReturnTarget() { Object.assign(returnTarget, EMPTY_TARGET()); }

// Saldo a favor del proveedor elegido y si se aplica a la factura en curso.
export const credit = { supplierId: null, balance: 0, apply: false };

export let currentSupplier = null;

export const HISTORY_PAGE_SIZE = 10;

// El proveedor actual es una referencia reasignable: otros módulos no pueden
// reasignar el binding importado, así que usan este setter.
export function setCurrentSupplier(value) { currentSupplier = value; }
