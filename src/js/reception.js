// ============================================
// RECEPTION.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, requireOnline, money } from './utils.js';
import { sb, cart, returns, currentSupplier, setCurrentSupplier, returnTarget, resetReturnTarget, credit } from './config.js';
import { renderCart, updateCartSummary, computeTotals, targetValid } from './cart.js';
import { clearInvoiceCache } from './returns.js';
import { cargarInventario } from './products.js';
import { calcItemAmounts, calcReturnAmount } from './pricing.js';
import { clearSession } from './session.js';
import { renderSupplierCard, cargarSaldoProveedor } from './suppliers.js';

/** Líneas de devolución con su destino (una sola para toda la operación). */
function buildReturnLines() {
    const t = returnTarget;
    return returns.map(r => ({
        product_id:       r.productId,
        name:             r.name,
        reason:           r.reason === 'averiado' ? 'averiado' : 'vencido',
        qty:              Number(r.qty) || 0,
        unit_value:       Number(r.unitValue) || 0,
        amount:           calcReturnAmount(r),
        adjust_stock:     !!r.adjustStock,
        dest:             t.mode || 'esta',
        dest_supplier_id: t.supplierId ?? null,
        dest_supplier_name: t.supplierName || null,
        dest_reception_id: t.mode === 'factura' ? t.receptionId : null,
        dest_invoice:     t.mode === 'factura' ? t.invoiceNumber : null
    }));
}

const isOldFunction = (e) => !!e && (e.code === 'PGRST202' || /could not find the function/i.test(e.message || ''));
const NEEDS_SQL = 'Falta actualizar la base de datos: ejecuta supabase-devoluciones-credito.sql en Supabase.';

function friendlyError(e) {
    const m = e?.message || '';
    if (m.includes('INSUFFICIENT_CREDIT')) return 'El saldo a favor ya no alcanza; actualízalo e inténtalo de nuevo';
    if (m.includes('INVOICE_NOT_FOUND'))   return 'La factura elegida ya no existe';
    if (m.includes('SUPPLIER_NOT_FOUND'))  return 'El proveedor elegido ya no existe';
    return null;
}

/** Devoluciones sin factura nueva: quedan como saldo a favor o como nota contra una factura. */
async function registrarSoloDevoluciones() {
    if (!targetValid() || returnTarget.mode === 'esta') {
        notify('Elige el proveedor (contado) o la factura (crédito) a la que va la devolución', 'error'); return false;
    }
    const { error } = await sb.rpc('register_returns', { p_returns: buildReturnLines() });
    if (error) {
        if (isOldFunction(error)) { notify(NEEDS_SQL, 'error'); return false; }
        throw error;
    }
    notify(returnTarget.mode === 'saldo' ? '✅ Devolución registrada: saldo a favor' : '✅ Devolución aplicada a la factura ' + returnTarget.invoiceNumber);
    return true;
}

/** Construye la recepción a partir del carrito con los mismos importes que ve el usuario.
 *
 *  - Cada ítem guarda lo FACTURADO (`qty`, `total`) y lo que se descuenta (`missing_*`);
 *    al inventario entra solo `received_qty`.
 *  - `total_amount` es lo que realmente se paga: factura − faltantes − devoluciones. */
function buildReception(invoiceNum, supplier) {
    const items = cart.map(item => {
        const a = calcItemAmounts(item);
        return {
            product_id:     item.productId,
            name:           item.name,
            qty:            a.qty,
            missing_qty:    a.missing,
            received_qty:   a.received,
            missing_reason: a.missing > 0 ? (item.missingReason === 'danado' ? 'danado' : 'faltante') : null,
            missing_amount: a.missingAmount,
            purchase_price: a.purchase,
            sale_price:     Number(item.salePrice) || 0,
            has_iva:        item.hasIva ?? a.ivaRate > 0,
            iva_rate:       a.ivaRate,
            extra_tax_rate: a.extraTaxRate,
            ico_value:      a.icoUnit,          // ICO por unidad (pesos)
            ico:            a.ico,              // ICO de toda la línea
            profit_rate:    a.utilidadRate,
            subtotal:       a.subtotal,
            iva:            a.iva,
            extra_tax:      a.extraTax,
            profit:         a.profit,
            total:          a.total
        };
    });

    const returnItems = buildReturnLines();

    const t   = computeTotals();
    const sum = (key) => items.reduce((acc, i) => acc + i[key], 0);
    return {
        items,
        returns: returnItems,
        reception: {
            invoice_number: invoiceNum,
            supplier_id:    supplier.id,
            total_items:    t.received,
            subtotal:       sum('subtotal'),
            total_iva:      sum('iva'),
            total_amount:   t.payable,
            gross_amount:   t.gross,
            missing_amount: t.missingAmount,
            returns_amount: t.returnsAmount,
            credit_applied: t.creditApplied
        }
    };
}

// ============================================
// CONFIRMAR RECEPCIÓN
// ============================================

export async function confirmarRecepcion() {
    const invoiceInput = $('invoiceNumber');
    const btn          = $('confirmBtn');
    if (!invoiceInput) { notify('❌ Error: Campo de factura no encontrado', 'error'); return; }

    const invoiceNum  = invoiceInput.value.trim();
    const currentSupp = currentSupplier;

    // ── Validaciones ─────────────────────────────────────────────────
    const returnsOnly = cart.length === 0 && returns.length > 0;
    if (!returnsOnly) {
        if (!invoiceNum)       { notify('Ingresa el número de factura', 'error'); invoiceInput.focus(); return; }
        if (!currentSupp)      { notify('Selecciona un proveedor', 'error'); return; }
        if (cart.length === 0) { notify('El carrito está vacío', 'error'); return; }
    }
    if (returns.length > 0 && !targetValid()) { notify('Elige el destino de la devolución (proveedor o factura)', 'error'); return; }
    const badReturn = returns.find(r => !(Number(r.qty) >= 1));
    if (badReturn)         { notify(`Revisa la cantidad de la devolución de ${badReturn.name}`, 'error'); return; }
    if (!requireOnline())  return;

    const totals = computeTotals();
    if (!returnsOnly && totals.payable < 0 &&
        !confirm(`Los descuentos (${money(totals.discount)}) superan la factura (${money(totals.gross)}).\n¿Registrar con ${money(-totals.payable)} a favor?`)) return;

    // Evita doble clic mientras la consulta está en curso
    if (btn?.disabled) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Procesando…'; }

    try {
        if (returnsOnly) {
            if (await registrarSoloDevoluciones()) {
                returns.length = 0; resetReturnTarget(); clearInvoiceCache(); clearSession();
                renderCart();
                await cargarSaldoProveedor();
            }
            return;
        }

        const { items, returns: returnItems, reception } = buildReception(invoiceNum, currentSupp);
        const needsLedger = reception.credit_applied > 0 || returnItems.some(r => r.dest === 'saldo' || r.dest === 'factura');
        logger.info(`Totales: ${reception.total_items} items, $${reception.total_amount.toLocaleString()}`);

        // RPC atómica: registra la recepción y actualiza el stock en una sola transacción.
        const baseParams = {
            p_invoice_number: reception.invoice_number,
            p_supplier_id:    reception.supplier_id,
            p_items:          items,
            p_subtotal:       reception.subtotal,
            p_total_iva:      reception.total_iva,
            p_total_amount:   reception.total_amount,
            p_total_items:    reception.total_items
        };
        const hasDiscounts = reception.missing_amount > 0 || returnItems.length > 0 ||
                             items.some(i => i.missing_qty > 0);

        const fullParams = {
            ...baseParams,
            p_returns:        returnItems,
            p_gross_amount:   reception.gross_amount,
            p_missing_amount: reception.missing_amount,
            p_returns_amount: reception.returns_amount
        };
        // `p_credit_applied` solo existe en la función nueva: si hace falta el libro de saldos se envía
        // siempre, así una base sin actualizar falla en voz alta en vez de ignorar el saldo en silencio.
        let { data: rpcData, error: rpcError } = await sb.rpc('complete_reception',
            needsLedger ? { ...fullParams, p_credit_applied: reception.credit_applied } : fullParams);

        const oldFunction = isOldFunction(rpcError);
        if (oldFunction) {
            if (needsLedger) { notify(NEEDS_SQL, 'error'); return; }
            if (hasDiscounts) {
                notify('Falta actualizar la base de datos: ejecuta supabase-faltantes-devoluciones.sql en Supabase para guardar faltantes y devoluciones.', 'error');
                return;
            }
            ({ data: rpcData, error: rpcError } = await sb.rpc('complete_reception', baseParams));
        }

        if (rpcError) {
            if (rpcError.message?.includes('DUPLICATE_INVOICE')) {
                notify(`⚠️ La factura #${invoiceNum} ya fue registrada`, 'error');
                return;
            }
            const friendly = friendlyError(rpcError);
            if (friendly) { notify('⚠️ ' + friendly, 'error'); if (/CREDIT/.test(rpcError.message)) cargarSaldoProveedor(); return; }
            throw rpcError;
        }

        logger.success('Recepción #' + rpcData.reception_id + ' registrada en el servidor');
        notify('✅ Recepción registrada exitosamente');

        // Limpiar la interfaz ya: la recepción quedó guardada aunque falle el refresco del stock.
        cart.length = 0;
        returns.length = 0;
        resetReturnTarget();
        clearInvoiceCache();
        credit.apply = false;
        setCurrentSupplier(null);
        cargarSaldoProveedor(null);
        renderSupplierCard();
        invoiceInput.value = '';
        const supplierDisplay = $('supplierDisplay');
        if (supplierDisplay) supplierDisplay.value = '';
        clearSession();
        renderCart();

        // El stock ya se actualizó en el servidor: recargar en vez de calcular a mano.
        try {
            await cargarInventario();
        } catch (refreshError) {
            logger.warn('No se pudo refrescar el inventario: ' + refreshError.message);
            notify('Recepción guardada, pero no se pudo actualizar el inventario. Recarga la página.', 'error');
        }

    } catch (e) {
        logger.error('Error detallado: ' + e.message);
        notify('Error al registrar recepción: ' + e.message, 'error');
    } finally {
        if (btn) btn.disabled = false;
        updateCartSummary();       // restaura el texto del botón según el estado
    }
}
