// ============================================
// SESSION.JS - Persistencia de la recepción en curso
// ============================================
// Guarda carrito + proveedor + nº de factura en localStorage para que
// recargar la página no haga perder la recepción a medio hacer.
import { $, logger } from './utils.js';
import { cart, currentSupplier, setCurrentSupplier } from './config.js';

const KEY = 'searys_session';

export function saveSession() {
    try {
        localStorage.setItem(KEY, JSON.stringify({
            cart,
            supplier: currentSupplier,
            invoice:  $('invoiceNumber')?.value || ''
        }));
    } catch (e) {
        logger.warn('No se pudo guardar la sesión: ' + e.message);
    }
}

export function restoreSession() {
    try {
        const raw = localStorage.getItem(KEY);
        if (!raw) return false;
        const s = JSON.parse(raw);

        cart.length = 0;
        if (Array.isArray(s.cart)) cart.push(...s.cart);
        setCurrentSupplier(s.supplier || null);

        const invoice = $('invoiceNumber');
        if (invoice) invoice.value = s.invoice || '';
        const display = $('supplierDisplay');
        if (display) display.value = s.supplier?.name || '';

        return cart.length > 0 || !!s.invoice || !!s.supplier;
    } catch (e) {
        logger.warn('Sesión guardada ilegible, se ignora: ' + e.message);
        localStorage.removeItem(KEY);
        return false;
    }
}

export function clearSession() {
    try { localStorage.removeItem(KEY); } catch { /* sin acceso a storage */ }
}
