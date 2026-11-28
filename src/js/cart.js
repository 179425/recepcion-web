// ============================================
// CART.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, escapeHtml, formatInternalCode } from './utils.js';
import { cart, inventory } from './config.js';
import { calcItemAmounts, impliedUtilidad } from './pricing.js';
import { saveSession } from './session.js';

// calcularPrecios se importa desde products.js.
// Para evitar una importación circular (products.js también importa cart.js),
// usamos inyección: products.js llama setCalcularPrecios() al cargarse.
let _calcularPrecios = null;
export function setCalcularPrecios(fn) { _calcularPrecios = fn; }

// ============================================
// RENDERIZADO DEL CARRITO
// ============================================

export function renderCart() {
    const container = $('cartContainer');
    if (!container) {
        logger.error('cartContainer no encontrado');
        return;
    }

    if (cart.length === 0) {
        container.innerHTML = `
            <div class="cart-empty">
                <div class="empty-icon"><svg class="i"><use href="#i-cart"/></svg></div>
                <strong>Aún no hay productos</strong>
                <span>Escanea un código o busca un producto para comenzar</span>
            </div>`;

        const summary = $('cartSummary');
        if (summary) summary.classList.add('empty-state');

        updateCartSummary();
        return;
    }

    const summary = $('cartSummary');
    if (summary) summary.classList.remove('empty-state');

    const fragment = document.createDocumentFragment();

    cart.forEach((item, index) => {
        const div = document.createElement('div');
        div.className = 'cart-item';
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
                </div>
            </div>
        `;
        fragment.appendChild(div);
    });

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
        const cartItem = e.target.closest('.cart-item');
        if (!cartItem) return;

        const index = parseInt(cartItem.dataset.index);
        if (isNaN(index)) return;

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

    let totalItems = 0;
    let totalDinero = 0;

    cart.forEach(item => {
        const a = calcItemAmounts(item);
        totalItems  += a.qty;
        totalDinero += a.total;     // mismo cálculo que se registra al confirmar
    });
    totalDinero = Math.round(totalDinero);

    totalItemsLabel.textContent = totalItems;
    totalLabel.textContent      = `$${totalDinero.toLocaleString('es-CO')}`;

    saveSession();   // la recepción en curso sobrevive a recargas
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

    const subtotal = cartItemElement.querySelector('.detail-subtotal');
    if (subtotal) {
        subtotal.textContent = `$${Math.round(calcItemAmounts(item).total).toLocaleString('es-CO')}`;
    }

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
    // Sin utilidad guardada, se deduce del precio de venta actual (antes quedaba en 0
    // y obligaba a reescribirla).
    utilidadInput.value = item.utilidadRate ||
        impliedUtilidad(item.purchasePrice, item.salePrice, item.ivaRate, item.extraTaxRate) || 0;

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
    if (confirm('¿Vaciar todo el carrito?')) {
        cart.length = 0;
        renderCart();
    }
}

logger.success('cart.js cargado');
