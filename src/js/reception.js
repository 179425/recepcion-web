// ============================================
// RECEPTION.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, vibrate, updateSyncBadge } from './utils.js';
import { sb, cart, inventory, currentSupplier, setCurrentSupplier } from './config.js';
import { OfflineManager } from './offline-manager.js';
import { renderCart, updateCartAfterSync } from './cart.js';
import { cargarInventario } from './products.js';
import { cargarProveedores } from './suppliers.js';
import { calcItemAmounts } from './pricing.js';
import { clearSession } from './session.js';

const isTemp = (id) => String(id).startsWith('temp_');

function hasTempIds() {
    return isTemp(currentSupplier?.id) || cart.some(item => isTemp(item.productId));
}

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
            items:          JSON.stringify(items),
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

    // Evita doble clic mientras hay diálogos/consultas en curso
    if (btn?.disabled) return;
    if (btn) { btn.disabled = true; btn.textContent = 'PROCESANDO...'; }

    try {
        // ── IDs temporales (proveedor/productos creados offline) ──────
        if (hasTempIds()) {
            const names = cart.filter(i => isTemp(i.productId)).map(i => i.name);
            let msg = '⚠️ Hay datos creados sin conexión que aún no están en el servidor:\n\n';
            if (isTemp(currentSupp.id)) msg += `• Proveedor "${currentSupp.name}"\n`;
            if (names.length)           msg += `• ${names.length} producto(s):\n  - ${names.join('\n  - ')}\n`;
            msg += '\n¿Sincronizar ahora para poder registrar la recepción?\n(Cancelar = guardar la recepción localmente)';

            if (confirm(msg)) {
                if (await OfflineManager.checkConnection(2)) {
                    notify('🔄 Sincronizando...');
                    try {
                        await OfflineManager.syncPendingReceptions();
                        // Aplicar al carrito y al proveedor actual los IDs reales (antes se
                        // omitía y el carrito seguía con temp_, repitiendo este aviso siempre).
                        const map = OfflineManager.getIdMap();
                        updateCartAfterSync(map.products, map.suppliers);
                        await cargarInventario();
                        await cargarProveedores();
                    } catch (syncError) {
                        logger.error('Error en sincronización: ' + syncError.message);
                        notify('❌ Error al sincronizar: ' + syncError.message, 'error');
                        return;
                    }
                } else {
                    notify('Sin conexión: la recepción se guardará localmente', 'error');
                }
            }
            // Si sigue habiendo IDs temporales, se registra en modo local (cola de sincronización).
        }

        const { items, reception } = buildReception(invoiceNum, currentSupp);
        logger.info(`Totales: ${reception.total_items} items, $${reception.total_amount.toLocaleString()}`);

        // Con IDs temporales NO se puede llamar al servidor: forzar modo local.
        const online = !hasTempIds() && await OfflineManager.checkConnection(2);

        if (online) {
            // ── MODO ONLINE (RPC atómica) ──────────────────────────────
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
                    vibrate([100, 50, 100, 50, 100]);
                    notify(`⚠️ La factura #${invoiceNum} ya fue registrada`, 'error');
                    return;
                }
                throw rpcError;
            }

            logger.success('Recepción #' + rpcData.reception_id + ' registrada en el servidor');
            vibrate([100, 50, 100]);
            notify('✅ Recepción registrada exitosamente');

            // El stock ya se actualizó atómicamente en el servidor: recargar en vez de calcular a mano.
            await cargarInventario();

        } else {
            // ── MODO LOCAL ────────────────────────────────────────────
            // PRIMERO se encola la recepción; solo si se guardó se toca el inventario
            // y se vacía el carrito (antes se vaciaba aunque el guardado fallara).
            const saved = OfflineManager.savePendingReception(reception);

            if (saved === 'duplicate') {
                notify(`⚠️ Ya hay una recepción pendiente de esa factura para este proveedor`, 'error');
                return;
            }
            if (saved !== true) {
                notify('❌ No se pudo guardar la recepción (¿almacenamiento lleno?). El carrito se conserva.', 'error');
                return;
            }

            items.forEach(item => {
                const product = inventory.find(p => p.id === item.product_id);
                if (product) {
                    product.quantity   = (Number(product.quantity) || 0) + item.qty;
                    product.sale_price = item.sale_price;
                }
            });
            OfflineManager.saveInventory([...inventory]);

            vibrate([100, 50, 100]);
            notify('🔴 Recepción guardada localmente (pendiente de sincronizar)');
            updateSyncBadge();
        }

        // ── Limpiar interfaz ──────────────────────────────────────────
        cart.length = 0;
        setCurrentSupplier(null);
        invoiceInput.value = '';
        const supplierDisplay = $('supplierDisplay');
        if (supplierDisplay) supplierDisplay.value = '';

        clearSession();
        renderCart();

    } catch (e) {
        logger.error('Error detallado: ' + e.message);
        notify('Error al registrar recepción: ' + e.message, 'error');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '✅ Confirmar'; }
    }
}
