// ============================================
// CART.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, escapeHtml, formatInternalCode, money } from './utils.js';
import { cart, returns, inventory, returnTarget, resetReturnTarget, credit, currentSupplier } from './config.js';
import { calcItemAmounts, calcReturnAmount, calcTotals, impliedUtilidad, unitCostWithTax } from './pricing.js';
import { saveSession } from './session.js';

// calcularPrecios se importa desde products.js.
// Para evitar una importación circular (products.js también importa cart.js),
// usamos inyección: products.js llama setCalcularPrecios() al cargarse.
let _calcularPrecios = null;
export function setCalcularPrecios(fn) { _calcularPrecios = fn; }

// ============================================
// DESTINO DE LAS DEVOLUCIONES Y TOTALES
// ============================================

/** ¿Se puede descontar de la factura en curso? Solo si hay productos y es el mismo proveedor. */
export const canUseCurrentInvoice = () =>
    !!currentSupplier && cart.length > 0 && (!returnTarget.supplierId || returnTarget.supplierId === currentSupplier.id);

/** El destino elegido es completo y posible (proveedor, y factura si es a crédito). */
export function targetValid() {
    const t = returnTarget;
    if (!t.mode || !t.supplierId) return false;
    if (t.mode === 'saldo')   return true;
    if (t.mode === 'esta')    return canUseCurrentInvoice();
    if (t.mode === 'factura') return !!t.receptionId;
    return false;
}

/** Texto corto de a dónde van las devoluciones. */
export function targetLabel() {
    const t = returnTarget;
    if (!t.mode) return '';
    if (t.mode === 'esta')  return 'Se descuenta de esta factura';
    if (t.mode === 'saldo') return `Saldo a favor · ${t.supplierName}`;
    return t.receptionId ? `Factura ${t.invoiceNumber} · ${t.supplierName}` : '';
}

/** Saldo a favor que se aplica a esta factura (0 si no se pidió o no hay). */
function creditToApply(basePayable) {
    if (!credit.apply || !currentSupplier || credit.supplierId !== currentSupplier.id) return 0;
    return Math.min(Math.round(credit.balance), Math.max(basePayable, 0));
}

/** Totales de la recepción en curso. Es EL cálculo: lo usan la pantalla y el registro al confirmar. */
export function computeTotals() {
    const returnsHere = returnTarget.mode === 'esta';
    let t = calcTotals(cart, returns, { returnsHere });
    const creditApplied = creditToApply(t.payable);
    if (creditApplied > 0) t = calcTotals(cart, returns, { returnsHere, creditApplied });
    return t;
}

// ============================================
// FALTANTES / DAÑADOS (por línea de la factura)
// ============================================
// La factura se ingresa tal cual llegó (qty = facturado). Si parte de la mercancía
// llegó dañada o no llegó, se marca aquí: esas unidades no entran al inventario y su
// valor (con impuestos) se descuenta del total a pagar.

const MISSING_REASONS = { faltante: 'Faltante', danado: 'Dañado' };
const RETURN_REASONS  = { vencido: 'Vencido', averiado: 'Averiado' };

const segHTML = (reasons, current, action) => `
    <div class="seg" role="group">
        ${Object.entries(reasons).map(([v, l]) =>
            `<button type="button" class="seg-btn${v === current ? ' on' : ''}" data-action="${action}" data-reason="${v}">${l}</button>`
        ).join('')}
    </div>`;

function missingHTML(item) {
    const a = calcItemAmounts(item);

    if (a.missing <= 0) {
        return `<button type="button" class="miss-open" data-action="miss-open">
                    <svg class="i"><use href="#i-alert"/></svg> Marcar faltante o dañado
                </button>`;
    }

    const reason = item.missingReason === 'danado' ? 'danado' : 'faltante';
    return `
        <div class="miss-panel">
            <span class="miss-title"><svg class="i"><use href="#i-alert"/></svg> No se recibe</span>
            ${segHTML(MISSING_REASONS, reason, 'miss-reason')}
            <div class="mini-stepper">
                <button type="button" class="qty-btn sm" data-action="miss-dec" aria-label="Menos" ${a.missing <= 1 ? 'disabled' : ''}><svg class="i"><use href="#i-minus"/></svg></button>
                <input type="number" class="miss-qty" value="${a.missing}" min="1" max="${a.qty}" inputmode="numeric" aria-label="Unidades que no se reciben">
                <button type="button" class="qty-btn sm" data-action="miss-inc" aria-label="Más" ${a.missing >= a.qty ? 'disabled' : ''}><svg class="i"><use href="#i-plus"/></svg></button>
            </div>
            <span class="miss-of">de ${a.qty} facturadas · entran <b>${a.received}</b></span>
            <span class="miss-amount">−${money(a.missingAmount)}</span>
            <button type="button" class="btn-icon sm" data-action="miss-clear" title="Quitar" aria-label="Quitar faltante"><svg class="i"><use href="#i-x"/></svg></button>
        </div>`;
}

function netHTML(item) {
    const a = calcItemAmounts(item);
    return a.missing > 0 ? `Neto <b>${money(a.net)}</b>` : '';
}

// ============================================
// DEVOLUCIONES AL PROVEEDOR
// ============================================
// Productos vencidos o averiados que se devuelven con esta factura: se descuentan de lo que
// se paga y (opcionalmente) salen del inventario. Se agregan desde returns.js.

const stockOf = (productId) => Number(inventory.find(p => p.id === productId)?.quantity) || 0;

function returnWarn(r) {
    const stock = stockOf(r.productId);
    return r.adjustStock && Number(r.qty) > stock
        ? `Supera el stock actual (${stock}): el inventario quedará en 0` : '';
}

function returnHTML(r, i) {
    const reason = r.reason === 'averiado' ? 'averiado' : 'vencido';
    return `
        <div class="return-item" data-ridx="${i}">
            <div class="ri-main">
                <span class="cart-item-number ret"><svg class="i"><use href="#i-undo"/></svg></span>
                <div class="ri-title">
                    <div class="cart-item-name">${escapeHtml(r.name)}</div>
                    <div class="cart-item-prices">${r.internalCode != null ? `<span class="cart-item-code">${formatInternalCode(r.internalCode)}</span>` : ''}Stock actual ${stockOf(r.productId)}</div>
                </div>
                ${segHTML(RETURN_REASONS, reason, 'ret-reason')}
                <div class="mini-stepper">
                    <button type="button" class="qty-btn sm" data-action="ret-dec" aria-label="Menos"><svg class="i"><use href="#i-minus"/></svg></button>
                    <input type="number" class="miss-qty ri-qty" value="${Number(r.qty) || 1}" min="1" inputmode="numeric" aria-label="Unidades a devolver">
                    <button type="button" class="qty-btn sm" data-action="ret-inc" aria-label="Más"><svg class="i"><use href="#i-plus"/></svg></button>
                </div>
                <label class="ri-unit-wrap"><span class="detail-label">Valor c/u</span>
                    <span class="input-wrap prefix"><span>$</span><input type="number" class="field-input num ri-unit" value="${Number(r.unitValue) || 0}" min="0" step="any" inputmode="decimal" aria-label="Valor unitario a descontar"></span>
                </label>
                <div class="ci-total">
                    <span class="detail-label">Descuento</span>
                    <span class="detail-value neg ri-amount">−${money(calcReturnAmount(r))}</span>
                </div>
                <button type="button" class="btn-icon btn-delete" data-action="ret-delete" title="Quitar devolución" aria-label="Quitar devolución"><svg class="i"><use href="#i-trash"/></svg></button>
            </div>
            <div class="ri-foot">
                <label class="check"><input type="checkbox" class="ri-stock" ${r.adjustStock ? 'checked' : ''}> Dar de baja del inventario</label>
                <span class="ri-warn">${escapeHtml(returnWarn(r))}</span>
            </div>
        </div>`;
}

/** Actualiza una tarjeta de devolución sin volver a dibujarla (para no perder el foco al escribir). */
function refreshReturnRow(el, r) {
    const q = el.querySelector('.ri-qty');
    if (q && document.activeElement !== q) q.value = r.qty;
    const amount = el.querySelector('.ri-amount');
    if (amount) amount.textContent = `−${money(calcReturnAmount(r))}`;
    const warn = el.querySelector('.ri-warn');
    if (warn) warn.textContent = returnWarn(r);
    el.querySelectorAll('[data-action="ret-reason"]').forEach(b => b.classList.toggle('on', b.dataset.reason === r.reason));
    updateCartSummary();
}

/** Agrega una devolución (o suma unidades si ya hay una igual). El valor por defecto es el
 *  costo de compra con impuestos del producto; se puede editar en la tarjeta. */
export function agregarDevolucion(productId, reason = 'vencido', qty = 1) {
    const product = inventory.find(p => p.id === productId);
    if (!product) { notify('❌ Producto no encontrado en inventario', 'error'); return null; }
    qty = Math.max(1, Math.floor(Number(qty)) || 1);

    let line = returns.find(r => r.productId === productId && r.reason === reason);
    if (line) {
        line.qty = Number(line.qty || 0) + qty;
    } else {
        line = {
            productId:    product.id,
            internalCode: product.internal_code ?? null,
            name:         product.name,
            reason,
            qty,
            unitValue:    Math.round(unitCostWithTax(product.purchase_price, product.iva_rate, product.extra_tax_rate, product.ico_value)),
            adjustStock:  true
        };
        returns.push(line);
    }
    renderCart();
    return line;
}

// ============================================
// RENDERIZADO DEL CARRITO
// ============================================

export function renderCart() {
    const container = $('cartContainer');
    if (!container) {
        logger.error('cartContainer no encontrado');
        return;
    }

    const summary = $('cartSummary');
    const isEmpty = cart.length === 0 && returns.length === 0;
    if (summary) summary.classList.toggle('empty-state', isEmpty);

    if (isEmpty) {
        container.innerHTML = `
            <div class="cart-empty">
                <div class="empty-icon"><svg class="i"><use href="#i-cart"/></svg></div>
                <strong>Aún no hay productos</strong>
                <span>Escanea un código o busca un producto para comenzar</span>
            </div>`;
        updateCartSummary();
        return;
    }

    const fragment = document.createDocumentFragment();

    // Con devoluciones se rotulan las dos secciones para que no se mezclen
    const sectionHead = (icon, text, cls = '') => {
        const h = document.createElement('div');
        h.className = 'section-label ' + cls;
        h.innerHTML = `<svg class="i"><use href="#${icon}"/></svg><span>${text}</span>`;
        return h;
    };
    if (returns.length > 0 && cart.length > 0) fragment.appendChild(sectionHead('i-package', 'Productos de la factura'));

    cart.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = 'cart-item' + (Number(item.missingQty) > 0 ? ' has-missing' : '');
        div.dataset.index = index;

        const itemName          = item.name || 'Sin nombre';
        const itemSalePrice     = Number(item.salePrice || item.purchasePrice || 0);
        const itemPurchasePrice = Number(item.purchasePrice || 0);
        const itemQty           = Number(item.qty || 1);
        const amounts           = calcItemAmounts(item);
        const itemSubtotal      = amounts.total;           // incluye IVA e impuesto extra
        const totalLabel        = amounts.hasTax ? 'TOTAL + IMP.' : 'SUBTOTAL';

        div.innerHTML = `
            <div class="cart-item-header">
                <div class="cart-item-title">
                    <span class="cart-item-number">${index + 1}</span>
                    <div>
                        <div class="cart-item-name">${escapeHtml(itemName)}</div>
                        <div class="cart-item-prices">${item.internalCode != null ? `<span class="cart-item-code" title="Código interno">${formatInternalCode(item.internalCode)}</span>` : ''}Venta <b>$${itemSalePrice.toLocaleString('es-CO')}</b> · Compra $${itemPurchasePrice.toLocaleString('es-CO')}</div>
                    </div>
                </div>
                <div class="cart-item-actions">
                    <button class="btn-icon btn-edit"   data-action="edit"   title="Editar"   aria-label="Editar producto"><svg class="i"><use href="#i-pencil"/></svg></button>
                    <button class="btn-icon btn-delete" data-action="delete" title="Eliminar" aria-label="Eliminar producto"><svg class="i"><use href="#i-trash"/></svg></button>
                </div>
            </div>

            <div class="cart-item-details">
                <div class="qty-edit-box">
                    <button type="button" class="qty-btn" data-action="qty-dec" aria-label="Disminuir cantidad" ${itemQty <= 1 ? 'disabled' : ''}><svg class="i"><use href="#i-minus"/></svg></button>
                    <div class="qty-box-value">
                        <span class="qty-display" data-action="edit-qty" title="Toca para escribir la cantidad">${itemQty}</span>
                        <input type="number" class="qty-edit-input-inline" value="${itemQty}" min="1" inputmode="numeric" style="display:none;">
                    </div>
                    <button type="button" class="qty-btn" data-action="qty-inc" aria-label="Aumentar cantidad"><svg class="i"><use href="#i-plus"/></svg></button>
                </div>
                <div class="ci-total">
                    <span class="detail-label">${totalLabel}</span>
                    <span class="detail-value detail-subtotal">$${Math.round(itemSubtotal).toLocaleString('es-CO')}</span>
                    <span class="ci-net">${netHTML(item)}</span>
                </div>
            </div>

            <div class="ci-missing">${missingHTML(item)}</div>
        `;
        fragment.appendChild(div);
    });

    if (returns.length > 0) {
        const head = sectionHead('i-undo', 'Devoluciones al proveedor', 'returns');
        const ok = targetValid();
        head.insertAdjacentHTML('beforeend', `
            <span class="dest-chip ${ok ? 'ok' : 'warn'}">${ok ? '→ ' + escapeHtml(targetLabel()) : 'Elige el proveedor o la factura'}</span>
            <button type="button" class="btn-link sm" data-action="ret-dest">${ok ? 'Cambiar' : 'Elegir'}</button>`);
        fragment.appendChild(head);
        returns.forEach((r, i) => {
            const t = document.createElement('div');
            t.innerHTML = returnHTML(r, i);
            fragment.appendChild(t.firstElementChild);
        });
    }

    container.innerHTML = '';
    container.appendChild(fragment);
    updateCartSummary();
}

// ============================================
// EVENT DELEGATION — un solo listener para todo el carrito
// ============================================

document.addEventListener('DOMContentLoaded', () => {
    const cartContainer = $('cartContainer');
    if (!cartContainer) {
        logger.error('cartContainer no encontrado en DOMContentLoaded');
        return;
    }

    // Clicks
    cartContainer.addEventListener('click', (e) => {
        if (e.target.closest('[data-action="ret-dest"]')) { window.dispatchEvent(new Event('open-return-dest')); return; }

        // Tarjetas de devolución
        const retEl = e.target.closest('.return-item');
        if (retEl) { handleReturnClick(e, retEl); return; }

        const cartItem = e.target.closest('.cart-item');
        if (!cartItem) return;

        const index = parseInt(cartItem.dataset.index);
        if (isNaN(index)) return;

        // Faltantes / dañados de la línea
        const missAction = e.target.closest('[data-action^="miss-"]')?.dataset.action;
        if (missAction) {
            const item = cart[index];
            const max  = Number(item.qty) || 1;
            if (missAction === 'miss-open')   { item.missingQty = 1; item.missingReason = item.missingReason || 'faltante'; }
            if (missAction === 'miss-inc')    item.missingQty = Math.min(max, (Number(item.missingQty) || 0) + 1);
            if (missAction === 'miss-dec')    item.missingQty = Math.max(1, (Number(item.missingQty) || 1) - 1);
            if (missAction === 'miss-clear')  item.missingQty = 0;
            if (missAction === 'miss-reason') item.missingReason = e.target.closest('[data-reason]').dataset.reason;
            updateSingleCartItem(index, cartItem);
            return;
        }

        if (e.target.closest('[data-action="edit"]')) {
            editCartItem(index);
            return;
        }

        if (e.target.closest('[data-action="delete"]')) {
            if (confirm('¿Eliminar este producto?')) {
                cart.splice(index, 1);
                renderCart();
            }
            return;
        }

        if (e.target.closest('[data-action="qty-inc"]')) {
            cart[index].qty = Number(cart[index].qty || 1) + 1;
            updateSingleCartItem(index, cartItem);
            return;
        }

        if (e.target.closest('[data-action="qty-dec"]')) {
            if (Number(cart[index].qty) > 1) {
                cart[index].qty = Number(cart[index].qty) - 1;
                updateSingleCartItem(index, cartItem);
            }
            return;
        }

        if (e.target.closest('[data-action="edit-qty"]')) {
            const qtyBox  = e.target.closest('.qty-edit-box');
            if (!qtyBox) return;
            const display = qtyBox.querySelector('.qty-display');
            const input   = qtyBox.querySelector('.qty-edit-input-inline');
            if (display && input) {
                display.style.display = 'none';
                input.style.display   = 'block';
                setTimeout(() => { input.focus(); input.select(); }, 0);
            }
        }
    });

    // Cantidad escrita a mano en faltantes
    cartContainer.addEventListener('change', (e) => {
        if (!e.target.classList.contains('miss-qty') || e.target.classList.contains('ri-qty')) return;
        const cartItem = e.target.closest('.cart-item');
        const index = parseInt(cartItem?.dataset.index);
        if (isNaN(index)) return;
        const max = Number(cart[index].qty) || 1;
        const v   = Math.floor(Number(e.target.value));
        cart[index].missingQty = isNaN(v) ? 0 : Math.max(0, Math.min(max, v));
        updateSingleCartItem(index, cartItem);
    });

    // Campos de las tarjetas de devolución (se actualizan al escribir, sin perder el foco)
    cartContainer.addEventListener('input', (e) => {
        const el = e.target.closest('.return-item');
        const r  = el && returns[parseInt(el.dataset.ridx)];
        if (!r) return;
        if (e.target.classList.contains('ri-qty'))  r.qty = Math.max(0, Math.floor(Number(e.target.value)) || 0);
        if (e.target.classList.contains('ri-unit')) r.unitValue = Math.max(0, Number(e.target.value) || 0);
        if (e.target.classList.contains('ri-stock')) r.adjustStock = e.target.checked;
        refreshReturnRow(el, r);
    });
    cartContainer.addEventListener('change', (e) => {
        const el = e.target.closest('.return-item');
        const r  = el && returns[parseInt(el.dataset.ridx)];
        if (!r) return;
        if (e.target.classList.contains('ri-stock')) { r.adjustStock = e.target.checked; refreshReturnRow(el, r); }
        if (e.target.classList.contains('ri-qty') && !(r.qty >= 1)) { r.qty = 1; refreshReturnRow(el, r); }
        if (e.target.classList.contains('ri-qty')) e.target.value = r.qty;
    });

    // Cambios en input de cantidad
    cartContainer.addEventListener('change', (e) => {
        if (!e.target.classList.contains('qty-edit-input-inline')) return;

        const cartItem = e.target.closest('.cart-item');
        if (!cartItem) return;

        const index = parseInt(cartItem.dataset.index);
        const qty   = parseInt(e.target.value);

        if (isNaN(qty) || qty <= 0) {
            if (confirm('¿Eliminar este producto?')) {
                cart.splice(index, 1);
                renderCart();
            } else {
                e.target.value = cart[index].qty;
                const display  = e.target.previousElementSibling;
                if (display) { display.style.display = 'block'; e.target.style.display = 'none'; }
            }
        } else {
            cart[index].qty = qty;
            updateSingleCartItem(index, cartItem);
        }
    });

    // Teclas Enter / Escape en edición inline
    cartContainer.addEventListener('keydown', (e) => {
        if (!e.target.classList.contains('qty-edit-input-inline')) return;

        const cartItem = e.target.closest('.cart-item');
        if (!cartItem) return;
        const index = parseInt(cartItem.dataset.index);

        if (e.key === 'Enter') {
            e.preventDefault();
            const qty = parseInt(e.target.value);
            if (!isNaN(qty) && qty > 0) {
                cart[index].qty = qty;
                updateSingleCartItem(index, cartItem);
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.target.value = cart[index].qty;
            const display  = e.target.previousElementSibling;
            if (display) { display.style.display = 'block'; e.target.style.display = 'none'; }
        }
    });

    // Blur — restaurar display
    cartContainer.addEventListener('blur', (e) => {
        if (!e.target.classList.contains('qty-edit-input-inline')) return;
        const display = e.target.previousElementSibling;
        if (display) { display.style.display = 'block'; e.target.style.display = 'none'; }
    }, true);
});

// ============================================
// RESUMEN DEL CARRITO
// ============================================

export function updateCartSummary() {
    const totalItemsLabel = $('totalItemsLabel');
    const totalLabel      = $('totalLabel');
    if (!totalItemsLabel || !totalLabel) return;

    const t = computeTotals();     // mismo cálculo que se registra al confirmar

    totalItemsLabel.textContent = t.received;
    const note = $('totalItemsNote');
    if (note) note.textContent = t.missingUnits > 0 ? `de ${t.units} facturadas` : '';

    const setText = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    const showRow = (id, on) => { const el = $(id); if (el) el.hidden = !on; };

    setText('invoiceTotalLabel', money(t.gross));
    setText('missingLabel',      `−${money(t.missingAmount)}`);
    setText('returnsLabel',      `−${money(t.returnsAmount)}`);
    setText('creditLabel',       `−${money(t.creditApplied)}`);
    showRow('rowMissing', t.missingAmount > 0);
    showRow('rowReturns', t.returnsAmount > 0);
    showRow('rowCredit',  t.creditApplied > 0);

    // Devolución que NO resta de esta factura: se informa a dónde va, sin tocar el total a pagar
    const elseRow = t.returnsElsewhere > 0;
    if (elseRow) {
        setText('returnsElseCaption', returnTarget.mode === 'saldo' ? 'Devolución → saldo a favor'
                                    : returnTarget.mode === 'factura' ? `Devolución → factura ${returnTarget.invoiceNumber}`
                                    : 'Devolución sin destino');
        setText('returnsElseLabel', money(t.returnsElsewhere));
    }
    showRow('rowReturnsElse', elseRow);
    showRow('rowInvoice', t.discount > 0);      // con descuentos se muestra el total de la factura

    // Saldo a favor disponible con este proveedor (se puede aplicar a la factura en curso)
    const hasCredit = !!currentSupplier && credit.supplierId === currentSupplier.id && credit.balance > 0 && cart.length > 0;
    showRow('creditBox', hasCredit);
    if (hasCredit) {
        setText('creditAvail', money(credit.balance));
        const btn = $('creditToggle');
        if (btn) { btn.textContent = credit.apply ? 'Quitar' : 'Aplicar'; btn.classList.toggle('on', credit.apply); }
    }

    // Si los descuentos superan la factura queda saldo a favor con el proveedor
    const owed = t.payable < 0;
    setText('totalCaption', owed ? 'Saldo a favor' : 'Total a pagar');
    totalLabel.textContent = money(Math.abs(t.payable));
    totalLabel.classList.toggle('credit', owed);

    // Con solo devoluciones (sin factura) el botón registra la devolución
    const confirmBtn = $('confirmBtn');
    if (confirmBtn && !confirmBtn.disabled) {
        confirmBtn.textContent = cart.length === 0 && returns.length > 0 ? 'Registrar devolución' : 'Confirmar recepción';
    }

    saveSession();   // la recepción en curso sobrevive a recargas
}

// El saldo a favor se cargó o cambió (suppliers.js) → recalcular
window.addEventListener('credit-changed', () => updateCartSummary());
window.addEventListener('return-target-changed', () => renderCart());
document.addEventListener('click', (e) => {
    if (!e.target.closest('#creditToggle')) return;
    credit.apply = !credit.apply;
    updateCartSummary();
});

function handleReturnClick(e, el) {
    const index = parseInt(el.dataset.ridx);
    const r = returns[index];
    const action = e.target.closest('[data-action]')?.dataset.action;
    if (!r || !action) return;

    if (action === 'ret-delete') {
        if (confirm('¿Quitar esta devolución?')) { returns.splice(index, 1); if (!returns.length) resetReturnTarget(); renderCart(); }
        return;
    }
    if (action === 'ret-inc')    r.qty = (Number(r.qty) || 0) + 1;
    if (action === 'ret-dec')    r.qty = Math.max(1, (Number(r.qty) || 1) - 1);
    if (action === 'ret-reason') r.reason = e.target.closest('[data-reason]').dataset.reason;
    refreshReturnRow(el, r);
}

// ============================================
// AGREGAR AL CARRITO
// ============================================

/** Agrega un producto. `qty` > 1 cuando se escanea el código de una caja o display
 *  (se suman las unidades que trae). */
export function agregarAlCarrito(productId, qty = 1) {
    qty = Math.max(1, Math.floor(Number(qty)) || 1);
    const product = inventory.find(p => p.id === productId);

    if (!product) {
        logger.error('Producto no encontrado: ' + productId);
        notify('❌ Producto no encontrado en inventario', 'error');
        return;
    }

    const existingIndex = cart.findIndex(item => item.productId === productId);

    if (existingIndex !== -1) {
        cart[existingIndex].qty = Number(cart[existingIndex].qty || 0) + qty;
        const cartItem = document.querySelector(`.cart-item[data-index="${existingIndex}"]`);
        if (cartItem) {
            updateSingleCartItem(existingIndex, cartItem);
        } else {
            renderCart();
        }
    } else {
        cart.push({
            productId:     product.id,
            internalCode:  product.internal_code ?? null,
            name:          product.name,
            purchasePrice: product.purchase_price || 0,
            salePrice:     product.sale_price     || 0,
            // Si la tabla products tiene estas columnas se usan; si no, quedan en 0
            // y se pueden fijar con ✏️ (calculadora).
            hasIva:        !!product.has_iva,
            ivaRate:       Number(product.iva_rate)       || 0,
            extraTaxRate:  Number(product.extra_tax_rate) || 0,
            icoUnit:       Number(product.ico_value)      || 0,   // ICO por unidad en pesos (no es %)
            utilidadRate:  Number(product.profit_rate)    || 0,
            qty
        });
        renderCart();
    }

    setTimeout(() => {
        const container = $('cartContainer');
        if (container) container.scrollTop = container.scrollHeight;
    }, 100);
}

// ============================================
// ACTUALIZAR UN ÍTEM SIN RE-RENDERIZAR TODO
// ============================================

export function updateSingleCartItem(index, cartItemElement) {
    const item = cart[index];
    if (!item) return;

    if (!cartItemElement) {
        cartItemElement = document.querySelector(`.cart-item[data-index="${index}"]`);
    }
    if (!cartItemElement) return;

    const qtyDisplay = cartItemElement.querySelector('.qty-display');
    const qtyInput   = cartItemElement.querySelector('.qty-edit-input-inline');

    if (qtyDisplay) { qtyDisplay.textContent = item.qty; qtyDisplay.style.display = 'block'; }
    if (qtyInput)   { qtyInput.value = item.qty;         qtyInput.style.display   = 'none';  }

    const decBtn = cartItemElement.querySelector('[data-action="qty-dec"]');
    if (decBtn) decBtn.disabled = Number(item.qty) <= 1;

    // Si se baja la cantidad facturada, los faltantes no pueden superarla
    if (Number(item.missingQty) > Number(item.qty)) item.missingQty = Number(item.qty);

    const subtotal = cartItemElement.querySelector('.detail-subtotal');
    if (subtotal) {
        subtotal.textContent = `$${Math.round(calcItemAmounts(item).total).toLocaleString('es-CO')}`;
    }

    const net = cartItemElement.querySelector('.ci-net');
    if (net) net.innerHTML = netHTML(item);
    const miss = cartItemElement.querySelector('.ci-missing');
    if (miss) miss.innerHTML = missingHTML(item);
    cartItemElement.classList.toggle('has-missing', Number(item.missingQty) > 0);

    updateCartSummary();
}

// ============================================
// EDITAR ÍTEM DEL CARRITO
// ============================================

export function editCartItem(index) {
    if (!cart[index]) return;

    const item    = cart[index];
    const product = inventory.find(p => p.id === item.productId);

    const nameInput      = $('newProductName');
    const barcodeInput   = $('newProductBarcode');
    const totalInput     = $('totalFacturado');
    const cantidadInput  = $('cantidadRecibida');
    const ivaInput       = $('ivaRate');
    const extraTaxInput  = $('extraTaxRate');
    const utilidadInput  = $('utilidadRate');
    const modal          = $('productModal');

    if (!nameInput || !modal) {
        logger.error('Elementos del modal no encontrados');
        return;
    }

    nameInput.value     = item.name;
    barcodeInput.value  = product?.barcode || '';
    totalInput.value    = item.purchasePrice;
    cantidadInput.value = 1;
    ivaInput.value      = item.ivaRate      || 0;
    extraTaxInput.value = item.extraTaxRate  || 0;
    if ($('icoValue')) $('icoValue').value = item.icoUnit || 0;   // con cantidad 1 el valor total = valor por unidad
    // Sin utilidad guardada, se deduce del precio de venta actual (antes quedaba en 0
    // y obligaba a reescribirla).
    utilidadInput.value = item.utilidadRate ||
        impliedUtilidad(item.purchasePrice, item.salePrice, item.ivaRate, item.extraTaxRate, item.icoUnit) || 0;

    modal.dataset.editIndex = index;
    // products.js escucha este evento para cargar el código interno y los códigos relacionados
    window.dispatchEvent(new CustomEvent('product-edit', { detail: { productId: item.productId } }));

    const modalTitle = modal.querySelector('h3');
    if (modalTitle) modalTitle.textContent = '✏️ Editar Producto';

    modal.classList.add('active');

    // calcularPrecios se inyecta desde products.js para evitar ciclo de imports
    if (_calcularPrecios) {
        _calcularPrecios();
    } else {
        logger.warn('editCartItem: calcularPrecios no inyectado aún');
    }
}

// ============================================
// VACIAR CARRITO
// ============================================

export function vaciarCarrito() {
    if (cart.length === 0 && returns.length === 0) return;
    if (confirm('¿Vaciar la recepción? Se quitan los productos y las devoluciones.')) {
        cart.length = 0;
        returns.length = 0;
        resetReturnTarget();
        credit.apply = false;
        renderCart();
    }
}

logger.success('cart.js cargado');
