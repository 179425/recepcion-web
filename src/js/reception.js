// ============================================
// RECEPTION.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, requireOnline } from './utils.js';
import { sb, cart, currentSupplier, setCurrentSupplier } from './config.js';
import { renderCart } from './cart.js';
import { cargarInventario } from './products.js';
import { calcItemAmounts } from './pricing.js';
import { clearSession } from './session.js';

/** Construye la recepción a partir del carrito con los mismos importes que ve el usuario. */
function buildReception(invoiceNum, supplier) {
    const items = cart.map(item => {
        const a = calcItemAmounts(item);
        return {
            product_id:     item.productId,
            name:           item.name,
            qty:            a.qty,
            purchase_price: a.purchase,
            sale_price:     Number(item.salePrice) || 0,
            has_iva:        item.hasIva ?? a.ivaRate > 0,
            iva_rate:       a.ivaRate,
            extra_tax_rate: a.extraTaxRate,
            profit_rate:    a.utilidadRate,
            subtotal:       a.subtotal,
            iva:            a.iva,
            extra_tax:      a.extraTax,
            profit:         a.profit,
            total:          a.total
        };
    });

    const sum = (key) => items.reduce((acc, i) => acc + i[key], 0);
    return {
        items,
        reception: {
            invoice_number: invoiceNum,
            supplier_id:    supplier.id,
            total_items:    sum('qty'),
            subtotal:       sum('subtotal'),
            total_iva:      sum('iva'),
            total_amount:   sum('total')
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
    if (!requireOnline())  return;

    // Evita doble clic mientras la consulta está en curso
    if (btn?.disabled) return;
    if (btn) { btn.disabled = true; btn.textContent = 'Procesando…'; }

    try {
        const { items, reception } = buildReception(invoiceNum, currentSupp);
        logger.info(`Totales: ${reception.total_items} items, $${reception.total_amount.toLocaleString()}`);

        // RPC atómica: registra la recepción y actualiza el stock en una sola transacción.
        const { data: rpcData, error: rpcError } = await sb.rpc('complete_reception', {
            p_invoice_number: reception.invoice_number,
            p_supplier_id:    reception.supplier_id,
            p_items:          items,
            p_subtotal:       reception.subtotal,
            p_total_iva:      reception.total_iva,
            p_total_amount:   reception.total_amount,
            p_total_items:    reception.total_items
        });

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
        setCurrentSupplier(null);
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
