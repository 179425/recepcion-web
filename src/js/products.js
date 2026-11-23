// ============================================
// PRODUCTS.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, escapeHtml, requireOnline } from './utils.js';
import { sb, inventory, cart } from './config.js';
import { renderCart, agregarAlCarrito, setCalcularPrecios } from './cart.js';
import { calcPrices } from './pricing.js';

// Registrar calcularPrecios en cart.js para que editCartItem pueda usarla
// sin crear un ciclo de imports (cart.js no importa products.js).
setCalcularPrecios(calcularPrecios);

const PAGE = 1000;                       // Supabase devuelve como máximo 1000 filas por consulta
const byName = (a, b) => String(a.name).localeCompare(String(b.name));

const TITLE_NEW  = '💰 Calculadora de Precios';
const TITLE_EDIT = '✏️ Editar Producto';

// ============================================
// CARGAR INVENTARIO
// ============================================

/** Descarga TODO el inventario paginando (Supabase corta en 1000 filas por consulta).
 *  Lanza el error si falla, para que quien llama decida qué hacer (reintentar, avisar). */
export async function cargarInventario() {
    const all = [];
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await sb.from('products').select('*').order('name').range(from, from + PAGE - 1);
        if (error) throw new Error('Error de Supabase: ' + error.message);
        if (!Array.isArray(data)) throw new Error('Respuesta inválida del servidor');
        all.push(...data);
        if (data.length < PAGE) break;
    }

    inventory.length = 0;
    inventory.push(...all.sort(byName));
    return inventory;
}

// ============================================
// BÚSQUEDA DE PRODUCTOS
// ============================================

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

let searchTimeout = null;

function hideSearchResults() {
    const resultsDiv = $('productSearchResults');
    if (resultsDiv) { resultsDiv.style.display = 'none'; resultsDiv.innerHTML = ''; }
}

/** Cancela una búsqueda pendiente y oculta los resultados. El lector de códigos la usa
 *  al pulsar Enter: sin esto, el temporizador pendiente volvía a abrir la lista. */
export function cancelProductSearch() {
    clearTimeout(searchTimeout);
    hideSearchResults();
}

export function renderProductSearch() {
    const findInput  = $('find');
    const resultsDiv = $('productSearchResults');
    if (!findInput || !resultsDiv) return;

    clearTimeout(searchTimeout);

    if (norm(findInput.value).split(/\s+/).filter(Boolean).length === 0) {
        hideSearchResults();
        return;
    }

    searchTimeout = setTimeout(() => {
        // Se lee el valor al ejecutarse (no al programarse): así nunca usa texto viejo.
        const tokens = norm(findInput.value).split(/\s+/).filter(Boolean);
        if (tokens.length === 0) { hideSearchResults(); return; }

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
                findInput.value = '';
                hideSearchResults();
                findInput.focus();      // listo para el siguiente producto
            };

            const price = Number(p.sale_price || 0).toLocaleString('es-CO');

            div.innerHTML = `
                <div class="search-item-name">${escapeHtml(p.name ?? 'Sin nombre')}</div>
                <div class="search-item-meta">
                    Stock: ${escapeHtml(p.quantity ?? 0)} | Precio: $${price}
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
    if (modalTitle) modalTitle.textContent = TITLE_NEW;

    modal.classList.add('active');
    setTimeout(() => { const n = $('newProductName'); if (n) n.focus(); }, 100);
}

export function limpiarModalProducto() {
    ['newProductName', 'newProductBarcode', 'totalFacturado', 'cantidadRecibida',
     'ivaRate', 'extraTaxRate', 'utilidadRate'].forEach(id => { const el = $(id); if (el) el.value = ''; });

    ['costoUnitario', 'totalImpuestos', 'costoConImpuestos', 'utilidadUnidad',
     'precioVentaFinal'].forEach(id => { const el = $(id); if (el) el.textContent = '$0'; });
}

export function closeProductModal() {
    const modal = $('productModal');
    if (!modal) return;

    modal.classList.remove('active');
    modal.dataset.editIndex = '';
    limpiarModalProducto();

    const modalTitle = modal.querySelector('h3');
    if (modalTitle) modalTitle.textContent = TITLE_NEW;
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
}

// ============================================
// CREAR / EDITAR PRODUCTO
// ============================================

function barcodeTaken(barcode, exceptId) {
    return !!barcode && inventory.some(p => p.barcode && String(p.barcode) === barcode && p.id !== exceptId);
}

export async function crearProducto() {
    const nameInput = $('newProductName');
    const modal     = $('productModal');
    const saveBtn   = $('saveProductBtn');
    if (!nameInput || !modal) { notify('Error: Formulario no encontrado', 'error'); return; }
    if (saveBtn?.disabled) return;                       // evita doble clic / doble Enter

    const name      = nameInput.value.trim();
    const barcode   = $('newProductBarcode')?.value.trim() || '';
    const inputs    = readCalcInputs();
    const editIndex = modal.dataset.editIndex;
    const isEdit    = editIndex !== '' && editIndex !== undefined && editIndex !== null;

    if (!name)                                         { notify('El nombre es obligatorio', 'error'); nameInput.focus(); return; }
    if (inputs.totalFacturado <= 0 || inputs.cantidad <= 0) { notify('Debes ingresar el total facturado y la cantidad', 'error'); return; }
    if (!isEdit && inputs.utilidadRate <= 0)           { notify('Debes definir un porcentaje de utilidad', 'error'); return; }
    if (!requireOnline()) return;

    const r             = calcPrices(inputs);
    const purchasePrice = Math.round(r.costoUnitario);
    const salePrice     = r.precioVentaFinal;

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Guardando...'; }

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

            const { error: updateError } = await sb.from('products').update(fields).eq('id', productId);
            if (updateError) {
                logger.error('Error actualizando en BD: ' + updateError.message);
                notify('⚠️ Actualizado en el carrito, pero la base de datos rechazó el cambio', 'error');
            } else {
                const inInventory = inventory.find(p => p.id === productId);
                if (inInventory) Object.assign(inInventory, fields);
                notify('✅ Producto actualizado exitosamente');
            }

            renderCart();
            closeProductModal();
            return;
        }

        // ── CREAR NUEVO PRODUCTO ─────────────────────────────────────────
        if (barcodeTaken(barcode, null)) { notify('Ese código de barras ya pertenece a otro producto', 'error'); return; }

        const newProduct = { name, purchase_price: purchasePrice, sale_price: salePrice, quantity: 0, has_iva: inputs.ivaRate > 0 };
        if (barcode) newProduct.barcode = barcode;

        const { data: created, error } = await sb.from('products').insert(newProduct).select().single();
        if (error) throw error;

        notify('✅ Producto creado exitosamente');
        inventory.push(created);
        inventory.sort(byName);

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
    } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '💾 Guardar producto'; }
    }
}
