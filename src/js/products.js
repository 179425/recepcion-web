// ============================================
// PRODUCTS.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, updateSyncBadge } from './utils.js';
import { sb, inventory, cart } from './config.js';
import { OfflineManager } from './offline-manager.js';
import { renderCart, agregarAlCarrito, setCalcularPrecios } from './cart.js';
import { calcPrices } from './pricing.js';

// Registrar calcularPrecios en cart.js para que editCartItem pueda usarla
// sin crear un ciclo de imports (cart.js no importa products.js).
setCalcularPrecios(calcularPrecios);

const PAGE = 1000;                       // Supabase devuelve como máximo 1000 filas por consulta
const isTemp = (id) => String(id).startsWith('temp_');
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

// ============================================
// CARGAR INVENTARIO
// ============================================

/** Descarga TODO el inventario paginando (antes se cortaba en 1000 filas).
 *  strict=true: lanza el error en vez de tragárselo (para que los reintentos funcionen). */
export async function cargarInventario(strict = false) {
    const currentData = [...inventory];

    try {
        const all = [];
        for (let from = 0; ; from += PAGE) {
            const { data, error } = await sb.from('products').select('*').order('name').range(from, from + PAGE - 1);
            if (error) throw new Error('Error de Supabase: ' + error.message);
            if (!Array.isArray(data)) throw new Error('Respuesta inválida del servidor');
            all.push(...data);
            if (data.length < PAGE) break;
        }

        if (all.length === 0 && currentData.length > 0) {
            logger.warn('Servidor devolvió 0 productos; se mantienen los actuales');
            return currentData;
        }

        // Los productos creados offline que aún no se sincronizaron NO existen en el
        // servidor: hay que conservarlos o desaparecen del buscador antes de sincronizar.
        const pendingLocal = currentData.filter(p => isTemp(p.id));
        const merged = [...all, ...pendingLocal].sort(byName);

        inventory.length = 0;
        inventory.push(...merged);

        OfflineManager.saveInventory(merged);
        OfflineManager.updateLastSync();
        return merged;

    } catch (error) {
        logger.error('Error en cargarInventario: ' + error.message);
        if (strict) throw error;
        return currentData;
    }
}

// ============================================
// BÚSQUEDA DE PRODUCTOS
// ============================================

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

let searchTimeout = null;

export function renderProductSearch() {
    const findInput  = $('find');
    const resultsDiv = $('productSearchResults');
    if (!findInput || !resultsDiv) return;

    const tokens = norm(findInput.value).split(/\s+/).filter(Boolean);

    if (tokens.length === 0) {
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML     = '';
        return;
    }

    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
        // Sin tildes/mayúsculas y por palabras sueltas en cualquier orden ("coca 400")
        const filtered = inventory.filter(p => {
            const hay = norm(p.name) + ' ' + String(p.barcode ?? '');
            return tokens.every(t => hay.includes(t));
        });

        if (filtered.length === 0) {
            resultsDiv.style.display = 'none';
            return;
        }

        resultsDiv.style.display = 'block';
        resultsDiv.innerHTML     = '';

        filtered.slice(0, 8).forEach(p => {
            const div = document.createElement('div');
            div.className = 'search-item';
            div.onclick = () => {
                agregarAlCarrito(p.id);
                findInput.value          = '';
                resultsDiv.style.display = 'none';
                findInput.focus();      // listo para el siguiente producto
            };

            const tempBadge = isTemp(p.id) ? ' <span class="badge-offline">OFFLINE</span>' : '';
            const price = Number(p.sale_price || 0).toLocaleString('es-CO');

            div.innerHTML = `
                <div class="search-item-name">${p.name ?? 'Sin nombre'}${tempBadge}</div>
                <div class="search-item-meta">
                    Stock: ${p.quantity ?? 0} | Precio: $${price}
                    ${p.has_iva ? ' <span class="tag-iva">+IVA</span>' : ''}
                </div>
            `;
            resultsDiv.appendChild(div);
        });
    }, 120);
}

// ============================================
// MODAL DE PRODUCTO
// ============================================

export function openProductModal() {
    const modal = $('productModal');
    if (!modal) { notify('Error: Modal no encontrado', 'error'); return; }

    limpiarModalProducto();
    modal.dataset.editIndex = '';

    const modalTitle = modal.querySelector('h3');
    if (modalTitle) modalTitle.textContent = '💰 Calculadora de Precios';

    modal.classList.add('active');
    setTimeout(() => { const n = $('newProductName'); if (n) n.focus(); }, 100);
}

export function limpiarModalProducto() {
    ['newProductName', 'newProductBarcode', 'totalFacturado', 'cantidadRecibida',
     'ivaRate', 'extraTaxRate', 'utilidadRate'].forEach(id => { const el = $(id); if (el) el.value = ''; });

    ['costoUnitario', 'totalImpuestos', 'costoConImpuestos', 'utilidadUnidad',
     'precioVentaFinal', 'resumenCosto', 'resumenVenta'].forEach(id => { const el = $(id); if (el) el.textContent = '$0'; });
}

export function closeProductModal() {
    const modal = $('productModal');
    if (!modal) return;

    modal.classList.remove('active');
    modal.dataset.editIndex = '';
    limpiarModalProducto();

    const modalTitle = modal.querySelector('h3');
    if (modalTitle) modalTitle.textContent = '💰 Calculadora de Precios';
}

// ============================================
// CALCULADORA DE PRECIOS
// ============================================

function readCalcInputs() {
    return {
        totalFacturado: parseFloat($('totalFacturado')?.value)   || 0,
        cantidad:       parseFloat($('cantidadRecibida')?.value) || 0,
        ivaRate:        parseFloat($('ivaRate')?.value)          || 0,
        extraTaxRate:   parseFloat($('extraTaxRate')?.value)     || 0,
        utilidadRate:   parseFloat($('utilidadRate')?.value)     || 0
    };
}

export function calcularPrecios() {
    const r = calcPrices(readCalcInputs());
    const money = (n) => `$${Math.round(n).toLocaleString('es-CO')}`;
    const set = (id, val) => { const el = $(id); if (el) el.textContent = val; };

    set('costoUnitario',     money(r.costoUnitario));
    set('totalImpuestos',    money(r.totalImpuestosUnidad));
    set('costoConImpuestos', money(r.costoConImpuestos));
    set('utilidadUnidad',    money(r.utilidadUnidad));
    set('precioVentaFinal',  money(r.precioVentaFinal));
    set('resumenCosto',      money(r.costoUnitario));
    set('resumenVenta',      money(r.precioVentaFinal));
}

// ============================================
// CREAR / EDITAR PRODUCTO
// ============================================

function barcodeTaken(barcode, exceptId) {
    return !!barcode && inventory.some(p => p.barcode && String(p.barcode) === barcode && p.id !== exceptId);
}

/** Actualiza el producto temporal también en la cola de sincronización. */
function updatePendingProduct(tempId, fields) {
    const key = OfflineManager.KEYS.PENDING_PRODUCTS;
    const pending = JSON.parse(localStorage.getItem(key) || '[]');
    const entry = pending.find(p => p.tempId === tempId);
    if (entry) {
        Object.assign(entry.product, fields);
        localStorage.setItem(key, JSON.stringify(pending));
    }
}

export async function crearProducto() {
    const nameInput = $('newProductName');
    const modal     = $('productModal');
    if (!nameInput || !modal) { notify('Error: Formulario no encontrado', 'error'); return; }

    const name      = nameInput.value.trim();
    const barcode   = $('newProductBarcode')?.value.trim() || '';
    const inputs    = readCalcInputs();
    const editIndex = modal.dataset.editIndex;
    const isEdit    = editIndex !== '' && editIndex !== undefined && editIndex !== null;

    if (!name)                                         { notify('El nombre es obligatorio', 'error'); nameInput.focus(); return; }
    if (inputs.totalFacturado <= 0 || inputs.cantidad <= 0) { notify('Debes ingresar el total facturado y la cantidad', 'error'); return; }
    if (!isEdit && inputs.utilidadRate <= 0)           { notify('Debes definir un porcentaje de utilidad', 'error'); return; }

    const r             = calcPrices(inputs);
    const purchasePrice = Math.round(r.costoUnitario);
    const salePrice     = r.precioVentaFinal;

    const hasConnection = await OfflineManager.checkConnection();

    try {
        // ── EDICIÓN DE ÍTEM EN CARRITO ───────────────────────────────────
        const idx = parseInt(editIndex);
        if (isEdit && !isNaN(idx) && cart[idx]) {
            const item      = cart[idx];
            const productId = item.productId;

            if (barcodeTaken(barcode, productId)) { notify('Ese código de barras ya pertenece a otro producto', 'error'); return; }

            item.name          = name;
            item.purchasePrice = purchasePrice;
            item.salePrice     = salePrice;
            item.hasIva        = inputs.ivaRate > 0;
            item.ivaRate       = inputs.ivaRate;
            item.extraTaxRate  = inputs.extraTaxRate;
            item.utilidadRate  = inputs.utilidadRate;

            const fields = { name, purchase_price: purchasePrice, sale_price: salePrice, has_iva: inputs.ivaRate > 0 };
            if (barcode) fields.barcode = barcode;
            const inInventory = inventory.find(p => p.id === productId);

            if (isTemp(productId)) {
                // Producto creado offline: se corrige en inventario local y en la cola de sync
                if (inInventory) Object.assign(inInventory, fields);
                updatePendingProduct(productId, fields);
                OfflineManager.saveInventory([...inventory]);
                notify('✅ Producto actualizado (pendiente de sincronizar)');
            } else if (hasConnection) {
                const { error: updateError } = await sb.from('products').update(fields).eq('id', productId);
                if (updateError) {
                    logger.error('Error actualizando en BD: ' + updateError.message);
                    notify('⚠️ Actualizado en el carrito, pero la base de datos rechazó el cambio', 'error');
                } else {
                    if (inInventory) Object.assign(inInventory, fields);
                    OfflineManager.saveInventory([...inventory]);
                    notify('✅ Producto actualizado exitosamente');
                }
            } else {
                notify('🔴 Sin conexión: el cambio vale solo para esta recepción; el producto no se modificó', 'error');
            }

            renderCart();
            closeProductModal();
            return;
        }

        // ── CREAR NUEVO PRODUCTO ─────────────────────────────────────────
        if (barcodeTaken(barcode, null)) { notify('Ese código de barras ya pertenece a otro producto', 'error'); return; }

        const newProduct = { name, purchase_price: purchasePrice, sale_price: salePrice, quantity: 0, has_iva: inputs.ivaRate > 0 };
        if (barcode) newProduct.barcode = barcode;

        let created;
        if (hasConnection) {
            const { data, error } = await sb.from('products').insert(newProduct).select().single();
            if (error) throw error;
            created = data;
            notify('✅ Producto creado exitosamente');
            OfflineManager.updateLastSync();
        } else {
            const tempId = 'temp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11);
            created = { ...newProduct, id: tempId, is_temp: true, created_offline: true, pending_sync: true };

            const pending = JSON.parse(localStorage.getItem('searys_pending_products') || '[]');
            pending.push({ tempId, product: newProduct, timestamp: new Date().toISOString() });
            localStorage.setItem('searys_pending_products', JSON.stringify(pending));

            updateSyncBadge();
            notify('🔴 Producto creado localmente (pendiente de sincronizar)', 'success');
        }

        inventory.push(created);
        inventory.sort(byName);
        OfflineManager.saveInventory([...inventory]);

        closeProductModal();
        if (confirm('¿Deseas agregar este producto al carrito?')) {
            agregarAlCarrito(created.id);
            // conservar impuestos/utilidad calculados en la ficha
            const line = cart.find(i => i.productId === created.id);
            if (line) Object.assign(line, { hasIva: inputs.ivaRate > 0, ivaRate: inputs.ivaRate,
                                            extraTaxRate: inputs.extraTaxRate, utilidadRate: inputs.utilidadRate });
            renderCart();
        }

    } catch (e) {
        logger.error('Error completo: ' + e.message);
        notify('Error al guardar producto: ' + e.message, 'error');
    }
}
