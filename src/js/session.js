// ============================================
// SESSION.JS - Persistencia de la recepción en curso
// ============================================
// Guarda carrito + proveedor + nº de factura en localStorage para que
// recargar la página no haga perder la recepción a medio hacer.
import { $, logger } from './utils.js';
import { cart, returns, returnTarget, resetReturnTarget, currentSupplier, setCurrentSupplier } from './config.js';

const KEY = 'searys_session';

export function saveSession() {
    try {
        localStorage.setItem(KEY, JSON.stringify({
            cart,
            returns,
            returnTarget,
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

        // Descarta restos de la antigua versión offline (IDs "temp_…"): ya no existen.
        const isLegacyTemp = (id) => String(id).startsWith('temp_');

        cart.length = 0;
        if (Array.isArray(s.cart)) cart.push(...s.cart.filter(i => !isLegacyTemp(i.productId)));
        setCurrentSupplier(s.supplier && !isLegacyTemp(s.supplier.id) ? s.supplier : null);

        returns.length = 0;
        if (Array.isArray(s.returns)) returns.push(...s.returns.filter(r => !isLegacyTemp(r.productId)));

        resetReturnTarget();
        if (returns.length > 0) {
            if (s.returnTarget && s.returnTarget.mode) Object.assign(returnTarget, s.returnTarget);
            else if (currentSupplier) {
                // Sesiones guardadas antes de existir el destino: se descontaban de la factura en curso
                Object.assign(returnTarget, { mode: 'esta', supplierId: currentSupplier.id, supplierName: currentSupplier.name });
            }
        }

        const invoice = $('invoiceNumber');
        if (invoice) invoice.value = s.invoice || '';
        const display = $('supplierDisplay');
        if (display) display.value = currentSupplier?.name || '';

        return cart.length > 0 || returns.length > 0 || !!s.invoice || !!currentSupplier;
    } catch (e) {
        logger.warn('Sesión guardada ilegible, se ignora: ' + e.message);
        localStorage.removeItem(KEY);
        return false;
    }
}

export function clearSession() {
    try { localStorage.removeItem(KEY); } catch { /* sin acceso a storage */ }
}
