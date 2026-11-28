// ============================================
// PRODUCTS.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, escapeHtml, requireOnline, formatInternalCode } from './utils.js';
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

    await attachCodes(all);

    inventory.length = 0;
    inventory.push(...all.sort(byName));
    return inventory;
}

/** Descarga los códigos relacionados (caja, display…) y los cuelga de cada producto en `p.codes`.
 *  Si la tabla aún no existe (falta correr el SQL) la app sigue funcionando sin ellos. */
async function attachCodes(products) {
    const byProduct = new Map();
    try {
        for (let from = 0; ; from += PAGE) {
            const { data, error } = await sb.from('product_codes').select('*').range(from, from + PAGE - 1);
            if (error) throw error;
            (data || []).forEach(c => {
                const k = String(c.product_id);
                if (!byProduct.has(k)) byProduct.set(k, []);
                byProduct.get(k).push(c);
            });
            if (!data || data.length < PAGE) break;
        }
    } catch (e) {
        logger.warn('No se pudieron cargar los códigos relacionados: ' + (e.message || e));
    }
    products.forEach(p => { p.codes = byProduct.get(String(p.id)) || []; });
}

// ============================================
// CÓDIGOS (unidad, caja, display, interno)
// ============================================

export const CODE_KINDS = { caja: 'Caja', display: 'Display', paquete: 'Paquete', otro: 'Otro' };

/** Busca por código exacto: de barras (unidad), de caja/display/etc. o interno.
 *  Devuelve el producto y cuántas unidades representa ese código. */
export function findByCode(raw) {
    const code = String(raw ?? '').trim();
    if (!code) return null;
    const k = norm(code);

    const unit = inventory.find(p => p.barcode && norm(p.barcode) === k);
    if (unit) return { product: unit, units: 1, kind: 'unidad' };

    for (const p of inventory) {
        const c = (p.codes || []).find(c => norm(c.code) === k);
        if (c) return { product: p, units: Number(c.units) || 1, kind: c.kind };
    }

    if (/^\d+$/.test(code)) {
        const p = inventory.find(p => p.internal_code != null && Number(p.internal_code) === Number(code));
        if (p) return { product: p, units: 1, kind: 'interno' };
    }
    return null;
}

/** ¿Ese código ya lo usa otro producto? (barras, caja, display…) */
function codeTaken(code, exceptId) {
    const k = norm(code);
    return inventory.some(p => p.id !== exceptId &&
        ((p.barcode && norm(p.barcode) === k) || (p.codes || []).some(c => norm(c.code) === k)));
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
            const hay = norm(p.name) + ' ' + String(p.barcode ?? '') + ' ' +
                formatInternalCode(p.internal_code) + ' ' + String(p.internal_code ?? '') + ' ' +
                (p.codes || []).map(c => norm(c.code)).join(' ');
            return tokens.every(t => hay.includes(t));
        });

        if (filtered.length === 0) {
            resultsDiv.style.display = 'none';
            return;
        }

        resultsDiv.style.display = 'block';
        resultsDiv.innerHTML     = '';

        const typed = norm(findInput.value.trim());
        filtered.slice(0, 8).forEach(p => {
            // Si lo escrito es exactamente el código de una caja/display, se agregan sus unidades
            const hit = (p.codes || []).find(c => norm(c.code) === typed);
            const units = hit ? Number(hit.units) || 1 : 1;
            const div = document.createElement('div');
            div.className = 'search-item';
            div.onclick = () => {
                agregarAlCarrito(p.id, units);
                findInput.value = '';
                hideSearchResults();
                findInput.focus();      // listo para el siguiente producto
            };

            const price = Number(p.sale_price || 0).toLocaleString('es-CO');

            div.innerHTML = `
                <div class="search-item-name">${p.internal_code != null ? `<span class="code-chip">${formatInternalCode(p.internal_code)}</span>` : ''}${escapeHtml(p.name ?? 'Sin nombre')}</div>
                <div class="search-item-meta">
                    Stock: ${escapeHtml(p.quantity ?? 0)} | Precio: $${price}
                    ${p.has_iva ? ' <span class="tag-iva">+IVA</span>' : ''}
                    ${hit ? ` <span class="tag-pack">${escapeHtml(CODE_KINDS[hit.kind] || hit.kind)} ×${units}${hit.price > 0 ? ' · $' + Number(hit.price).toLocaleString('es-CO') : ''}</span>` : ''}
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

    setCodeRows([]);
    setInternalBadge(null);
}

// ============================================
// FILAS DE CÓDIGOS RELACIONADOS (caja, display…)
// ============================================

function setInternalBadge(product) {
    const el = $('internalCodeBadge');
    if (!el) return;
    if (product && product.internal_code != null) {
        el.textContent = 'Código interno ' + formatInternalCode(product.internal_code);
        el.classList.add('assigned');
    } else {
        el.textContent = product ? '' : 'Código interno: se asigna al guardar';
        el.classList.remove('assigned');
    }
}

export function addCodeRow(data = {}) {
    const list = $('extraCodes');
    if (!list) return;

    const row = document.createElement('div');
    row.className = 'code-row';
    row.innerHTML = `
        <select class="field-input code-kind" aria-label="Tipo de código">
            ${Object.entries(CODE_KINDS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}
        </select>
        <input type="text" class="field-input code-value" placeholder="Código de barras" autocomplete="off" aria-label="Código">
        <div class="input-wrap suffix">
            <input type="number" class="field-input num code-units" min="1" step="1" inputmode="numeric" placeholder="12" aria-label="Unidades que contiene">
            <span>un.</span>
        </div>
        <div class="input-wrap prefix">
            <span>$</span>
            <input type="number" class="field-input num code-price" min="0" step="any" inputmode="decimal" placeholder="Precio" aria-label="Precio de venta de la presentación">
        </div>
        <button type="button" class="btn-icon btn-delete" aria-label="Quitar código" title="Quitar">
            <svg class="i"><use href="#i-x"/></svg>
        </button>
        <div class="code-hint" aria-live="polite"></div>`;

    row.querySelector('.code-kind').value  = CODE_KINDS[data.kind] ? data.kind : 'caja';
    row.querySelector('.code-value').value = data.code ?? '';
    row.querySelector('.code-units').value = data.units ?? '';
    row.querySelector('.code-price').value = data.price ?? '';
    row.querySelector('.btn-delete').onclick = () => row.remove();
    row.addEventListener('input', refreshPackSavings);

    list.appendChild(row);
    refreshPackSavings();
    if (!data.code) row.querySelector('.code-value').focus();
}

/** Bajo cada presentación: precio por unidad y cuánto se ahorra frente a comprar sueltas. */
function refreshPackSavings() {
    const unitPrice = calcPrices(readCalcInputs()).precioVentaFinal || 0;
    const money = (n) => `$${Math.round(n).toLocaleString('es-CO')}`;

    document.querySelectorAll('#extraCodes .code-row').forEach(row => {
        const hint  = row.querySelector('.code-hint');
        const units = Math.floor(Number(row.querySelector('.code-units').value)) || 0;
        const price = Number(row.querySelector('.code-price').value);
        hint.className = 'code-hint';

        if (!units) { hint.textContent = ''; return; }
        if (!(price > 0)) {
            hint.textContent = unitPrice > 0
                ? `Sin precio: se venderá a ${units} × ${money(unitPrice)} = ${money(unitPrice * units)}`
                : '';
            return;
        }

        let text = `Equivale a ${money(price / units)} c/u`;
        if (unitPrice > 0) {
            const full = unitPrice * units;
            const save = (1 - price / full) * 100;
            if (save > 0.05)       { text += ` · ahorro de ${save.toFixed(1)}% frente a ${money(full)} por unidades`; hint.classList.add('good'); }
            else if (save < -0.05) { text = `⚠ Más caro que ${units} unidades sueltas (${money(full)})`; hint.classList.add('warn'); }
            else                   { text += ' · igual que por unidades'; }
        }
        hint.textContent = text;
    });
}

function setCodeRows(codes) {
    const list = $('extraCodes');
    if (!list) return;
    list.innerHTML = '';
    (codes || []).forEach(c => addCodeRow(c));
}

/** Lee las filas del formulario. Ignora las vacías; devuelve { rows, error }. */
function readCodeRows() {
    const rows = [];
    for (const el of document.querySelectorAll('#extraCodes .code-row')) {
        const code  = el.querySelector('.code-value').value.trim();
        const rawU  = el.querySelector('.code-units').value.trim();
        const kind  = el.querySelector('.code-kind').value;
        const rawP  = el.querySelector('.code-price').value.trim();
        if (!code && !rawU && !rawP) continue;
        if (!code) return { rows, error: 'Escribe el código de la fila de ' + (CODE_KINDS[kind] || kind).toLowerCase() };
        const units = Math.floor(Number(rawU));
        if (!(units >= 1)) return { rows, error: `Indica cuántas unidades trae el código ${code}` };
        const price = rawP === '' ? null : Number(rawP);
        if (price !== null && !(price >= 0)) return { rows, error: `El precio del código ${code} no es válido` };
        rows.push({ kind, code, units, price });
    }
    return { rows, error: '' };
}

/** Valida repetidos dentro del formulario y contra los demás productos. */
function validateCodes(barcode, rows, exceptId) {
    const seen = new Set(barcode ? [norm(barcode)] : []);
    for (const r of rows) {
        const k = norm(r.code);
        if (seen.has(k)) return `El código ${r.code} está repetido en este producto`;
        seen.add(k);
    }
    const all = [barcode, ...rows.map(r => r.code)].filter(Boolean);
    for (const c of all) if (codeTaken(c, exceptId)) return `El código ${c} ya pertenece a otro producto`;
    return '';
}

/** Reemplaza los códigos relacionados del producto en la base de datos. */
async function syncCodes(productId, rows) {
    const del = await sb.from('product_codes').delete().eq('product_id', productId);
    if (del.error) throw del.error;
    if (rows.length === 0) return [];
    const { data, error } = await sb.from('product_codes')
        .insert(rows.map(r => ({ product_id: productId, kind: r.kind, code: r.code, units: r.units, price: r.price })))
        .select();
    if (error) throw error;
    return data || [];
}

// Al editar desde el carrito, cart.js avisa con este evento
window.addEventListener('product-edit', (e) => {
    const p = inventory.find(x => x.id === e.detail?.productId);
    setCodeRows(p?.codes || []);
    setInternalBadge(p || undefined);
});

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
    refreshPackSavings();
}

// ============================================
// CREAR / EDITAR PRODUCTO
// ============================================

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
    const { rows: codeRows, error: codeError } = readCodeRows();
    if (codeError) { notify(codeError, 'error'); return; }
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

            const codesMsg = validateCodes(barcode, codeRows, productId);
            if (codesMsg) { notify(codesMsg, 'error'); return; }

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

                let codesOk = true;
                try {
                    const saved = await syncCodes(productId, codeRows);
                    if (inInventory) inInventory.codes = saved;
                } catch (ce) {
                    codesOk = false;
                    logger.error('Error guardando códigos: ' + ce.message);
                    notify('Producto actualizado, pero no se guardaron los códigos: ' + ce.message, 'error');
                }
                if (codesOk) notify('✅ Producto actualizado exitosamente');
            }

            renderCart();
            closeProductModal();
            return;
        }

        // ── CREAR NUEVO PRODUCTO ─────────────────────────────────────────
        const newCodesMsg = validateCodes(barcode, codeRows, null);
        if (newCodesMsg) { notify(newCodesMsg, 'error'); return; }

        const newProduct = { name, purchase_price: purchasePrice, sale_price: salePrice, quantity: 0, has_iva: inputs.ivaRate > 0 };
        if (barcode) newProduct.barcode = barcode;

        const { data: created, error } = await sb.from('products').insert(newProduct).select().single();
        if (error) throw error;

        created.codes = [];
        let codesOk = true;
        if (codeRows.length) {
            try { created.codes = await syncCodes(created.id, codeRows); }
            catch (ce) {
                codesOk = false;
                logger.error('Error guardando códigos: ' + ce.message);
                notify('Producto creado, pero no se guardaron los códigos de caja/display: ' + ce.message, 'error');
            }
        }
        if (codesOk) {
            notify('✅ Producto creado' + (created.internal_code != null ? ' · Código interno ' + formatInternalCode(created.internal_code) : ''));
        }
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
