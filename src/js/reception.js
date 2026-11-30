// ============================================
// RECEPTION.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, requireOnline, money } from './utils.js';
import { sb, cart, returns, currentSupplier, setCurrentSupplier } from './config.js';
import { renderCart } from './cart.js';
import { cargarInventario } from './products.js';
import { calcItemAmounts, calcReturnAmount, calcTotals } from './pricing.js';
import { clearSession } from './session.js';
import { renderSupplierCard } from './suppliers.js';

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

    const returnItems = returns.map(r => ({
        product_id:   r.productId,
        name:         r.name,
        reason:       r.reason === 'averiado' ? 'averiado' : 'vencido',
        qty:          Number(r.qty) || 0,
        unit_value:   Number(r.unitValue) || 0,
        amount:       calcReturnAmount(r),
        adjust_stock: !!r.adjustStock
    }));

    const t   = calcTotals(cart, returns);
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
            returns_amount: t.returnsAmount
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
    if (!invoiceNum)       { notify('Ingresa el número de factura', 'error'); invoiceInput.focus(); return; }
    if (!currentSupp)      { notify('Selecciona un proveedor', 'error'); return; }
    if (cart.length === 0) { notify('El carrito está vacío', 'error'); return; }
    const badReturn = returns.find(r => !(Number(r.qty) >= 1));
    if (badReturn)         { notify(`Revisa la cantidad de la devolución de ${badReturn.name}`, 'error'); return; }
    if (!requireOnline())  return;

    const totals = calcTotals(cart, returns);
    if (totals.payable < 0 &&
        !confirm(`Los descuentos (${money(totals.discount)}) superan la factura (${money(totals.gross)}).\n¿Registrar con ${money(-totals.payable)} a favor?`)) return;

    // Evita doble clic mientras la consulta está en curso
    if (btn?.disabled) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Procesando…'; }

    try {
        const { items, returns: returnItems, reception } = buildReception(invoiceNum, currentSupp);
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

        let { data: rpcData, error: rpcError } = await sb.rpc('complete_reception', {
            ...baseParams,
            p_returns:        returnItems,
            p_gross_amount:   reception.gross_amount,
            p_missing_amount: reception.missing_amount,
            p_returns_amount: reception.returns_amount
        });

        // La base de datos aún no tiene la función nueva (falta correr supabase-faltantes-devoluciones.sql)
        const oldFunction = rpcError && (rpcError.code === 'PGRST202' || /could not find the function/i.test(rpcError.message || ''));
        if (oldFunction) {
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
            throw rpcError;
        }

        logger.success('Recepción #' + rpcData.reception_id + ' registrada en el servidor');
        notify('✅ Recepción registrada exitosamente');

        // Limpiar la interfaz ya: la recepción quedó guardada aunque falle el refresco del stock.
        cart.length = 0;
        returns.length = 0;
        setCurrentSupplier(null);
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
        if (btn) { btn.disabled = false; btn.textContent = 'Confirmar recepción'; }
    }
}
