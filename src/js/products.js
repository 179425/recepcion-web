// ============================================
// PRODUCTS.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, escapeHtml, requireOnline, formatInternalCode } from './utils.js';
import { sb, inventory, cart } from './config.js';
import { renderCart, agregarAlCarrito, setCalcularPrecios } from './cart.js';
import { calcPrices, calcPackPrice } from './pricing.js';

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
     'ivaRate', 'extraTaxRate', 'icoValue', 'utilidadRate'].forEach(id => { const el = $(id); if (el) el.value = ''; });

    setCodeRows([]);
    setInternalBadge(null);
    calcularPrecios();       // deja todos los resultados en $0 y apaga los atajos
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
        <select class="field-input code-kind" aria-label="Tipo de presentación">
            ${Object.entries(CODE_KINDS).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}
        </select>
        <input type="text" class="field-input code-value" placeholder="Código interno" autocomplete="off" aria-label="Código (vacío = código interno)">
        <div class="input-wrap suffix">
            <input type="number" class="field-input num code-units" min="1" step="1" inputmode="numeric" placeholder="12" aria-label="Unidades que contiene">
            <span>un.</span>
        </div>
        <div class="input-wrap prefix">
            <span>$</span>
            <input type="number" class="field-input num code-price" min="0" step="any" inputmode="decimal" placeholder="Auto" aria-label="Precio de venta de la presentación">
        </div>
        <button type="button" class="btn-icon btn-delete" aria-label="Quitar presentación" title="Quitar">
            <svg class="i"><use href="#i-x"/></svg>
        </button>
        <div class="code-hint" aria-live="polite"></div>`;

    row.querySelector('.code-kind').value  = CODE_KINDS[data.kind] ? data.kind : 'caja';
    row.querySelector('.code-value').value = data.code ?? '';
    row.querySelector('.code-units').value = data.units ?? '';

    // Precio guardado → manual. Sin precio → se calcula solo con el costo y la utilidad.
    const hasPrice = data.price !== undefined && data.price !== null && data.price !== '';
    row.dataset.mode = hasPrice ? 'manual' : 'auto';
    row.querySelector('.code-price').value = hasPrice ? data.price : '';

    row.querySelector('.btn-delete').onclick = () => row.remove();
    row.addEventListener('input', (e) => {
        // Escribir un precio lo vuelve manual; borrarlo, automático otra vez
        if (e.target.classList.contains('code-price')) row.dataset.mode = e.target.value === '' ? 'auto' : 'manual';
        refreshPackSavings();
    });
    row.addEventListener('focusin', (e) => { if (e.target.classList.contains('code-price')) e.target.select(); });
    row.addEventListener('click', (e) => {
        if (!e.target.closest('.hint-btn')) return;
        row.dataset.mode = 'auto';
        row.querySelector('.code-price').value = '';
        refreshPackSavings();
    });

    list.appendChild(row);
    refreshPackSavings();
    if (!data.units && !data.code) row.querySelector('.code-units').focus();   // fila nueva: lo primero es cuántas unidades trae
}

const money = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CO')}`;

/** Recalcula cada presentación: su precio automático y la nota de debajo
 *  (equivalencia por unidad, utilidad real y ahorro frente a comprar sueltas). */
function refreshPackSavings() {
    const inputs = readCalcInputs();
    const calc   = calcPrices(inputs);
    const unitPrice = calc.precioVentaFinal || 0;

    document.querySelectorAll('#extraCodes .code-row').forEach(row => {
        const hint       = row.querySelector('.code-hint');
        const priceInput = row.querySelector('.code-price');
        const units      = Math.floor(Number(row.querySelector('.code-units').value)) || 0;
        const manual     = row.dataset.mode === 'manual';

        if (!manual) {
            const auto = calcPackPrice(units, { costoConImpuestos: calc.costoConImpuestos, utilidadRate: inputs.utilidadRate });
            priceInput.value = auto > 0 ? auto : '';
        }
        priceInput.classList.toggle('is-auto', !manual);

        const price = Number(priceInput.value) || 0;
        hint.className = 'code-hint';
        hint.replaceChildren();
        const say = (text) => hint.append(text);

        if (!units) return;
        if (!(price > 0)) { say('Completa cantidad, total y utilidad arriba para calcular el precio'); return; }

        const perUnit = price / units;
        const cost    = calc.costoConImpuestos * units;

        if (!manual) {
            say(`Calculado: ${units} × ${money(calc.costoConImpuestos)} de costo + ${inputs.utilidadRate || 0}% de utilidad · ${money(perUnit)} c/u`);
            return;
        }

        let text = `Equivale a ${money(perUnit)} c/u`;
        if (cost > 0) {
            const real = (price / cost - 1) * 100;
            text += ` · utilidad ${real.toFixed(1).replace('.', ',')}%`;
            if (real < 0) hint.classList.add('warn');
        }
        if (unitPrice > 0) {
            const full = unitPrice * units;
            const save = (1 - price / full) * 100;
            if (save > 0.05)       { text += ` · ${save.toFixed(1).replace('.', ',')}% menos que ${units} sueltas`; if (!hint.classList.contains('warn')) hint.classList.add('good'); }
            else if (save < -0.05) { text += ` · más caro que ${units} sueltas (${money(full)})`; hint.classList.add('warn'); }
        }
        if (hint.classList.contains('warn') && price < cost) text = '⚠ Por debajo del costo · ' + text;
        say(text + ' ');

        const reset = document.createElement('button');
        reset.type = 'button'; reset.className = 'hint-btn'; reset.tabIndex = -1;
        reset.textContent = '↺ Calcular automático';
        hint.append(reset);
    });
}

function setCodeRows(codes) {
    const list = $('extraCodes');
    if (!list) return;
    list.innerHTML = '';
    (codes || []).forEach(c => addCodeRow(c));
}

/** Lee las filas del formulario. Ignora las vacías; devuelve { rows, error }.
 *  Una fila sin código es válida: usará el código interno del producto (ver resolveCodes). */
function readCodeRows() {
    const rows = [];
    for (const el of document.querySelectorAll('#extraCodes .code-row')) {
        const code  = el.querySelector('.code-value').value.trim();
        const rawU  = el.querySelector('.code-units').value.trim();
        const kind  = el.querySelector('.code-kind').value;
        const rawP  = el.querySelector('.code-price').value.trim();
        const manual = el.dataset.mode === 'manual';
        if (!code && !rawU && !manual) continue;                    // fila sin tocar
        const units = Math.floor(Number(rawU));
        if (!(units >= 1)) {
            const label = (CODE_KINDS[kind] || kind).toLowerCase();
            return { rows, error: code ? `Indica cuántas unidades trae el código ${code}` : `Indica cuántas unidades trae la presentación de ${label}` };
        }
        const price = rawP === '' ? null : Number(rawP);
        if (price !== null && !(price >= 0)) return { rows, error: `El precio de la presentación ${code || ''} no es válido` };
        rows.push({ kind, code, units, price });
    }
    return { rows, error: '' };
}

/** A las presentaciones sin código les pone el código interno del producto. Si hay más de una
 *  sin código, las siguientes llevan un sufijo (00012, 00012-2…) porque cada código es único. */
function resolveCodes(rows, internalCode) {
    const base = formatInternalCode(internalCode);
    const used = new Set(rows.filter(r => r.code).map(r => norm(r.code)));
    let n = 0;
    return rows.map(r => {
        if (r.code) return r;
        let code;
        do { code = n === 0 ? base : `${base}-${n + 1}`; n++; } while (used.has(norm(code)));
        used.add(norm(code));
        return { ...r, code };
    });
}

/** Valida repetidos dentro del formulario y contra los demás productos (ignora las filas sin código). */
function validateCodes(barcode, rows, exceptId) {
    const typed = rows.filter(r => r.code);
    const seen = new Set(barcode ? [norm(barcode)] : []);
    for (const r of typed) {
        const k = norm(r.code);
        if (seen.has(k)) return `El código ${r.code} está repetido en este producto`;
        seen.add(k);
    }
    const all = [barcode, ...typed.map(r => r.code)].filter(Boolean);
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
        icoTotal:       parseFloat($('icoValue')?.value)         || 0,   // valor en pesos, no %
        utilidadRate:   parseFloat($('utilidadRate')?.value)     || 0
    };
}

export function calcularPrecios() {
    const inputs = readCalcInputs();
    const r      = calcPrices(inputs);
    const set = (id, val) => { const el = $(id); if (el) el.textContent = val; };

    set('costoUnitario',     money(r.costoUnitario));
    set('costoUnitInline',   money(r.costoUnitario));
    set('resIva',            money(r.ivaUnidad));
    set('resExtra',          money(r.extraTaxUnidad));
    set('resIco',            money(r.icoUnidad));
    set('costoConImpuestos', money(r.costoConImpuestos));
    set('utilidadUnidad',    money(r.utilidadUnidad));
    set('precioVentaFinal',  money(r.precioVentaFinal));

    // El ICO se escribe como valor de toda la factura: se avisa cuánto queda por unidad
    set('icoNote', inputs.icoTotal > 0 && inputs.cantidad > 0 ? `${money(r.icoUnidad)} c/u` : '');

    // Atajos de IVA / utilidad: se marca el que coincide con lo escrito
    document.querySelectorAll('#productModal .chips').forEach(box => {
        const v = $(box.dataset.target)?.value;
        box.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', v !== '' && Number(v) === Number(c.dataset.v)));
    });

    refreshPackSavings();
}

// ── Formulario: Enter avanza al siguiente campo (el lector de códigos manda Enter al escanear,
//    y antes eso guardaba el producto a medias). Ctrl+Enter, o Enter en Utilidad, guarda. ──
function initProductForm() {
    const form = $('productForm');
    if (!form) return;

    form.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        const t = e.target;
        if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement)) return;   // botones: normal
        e.preventDefault();

        if (e.ctrlKey || e.metaKey || t.id === 'utilidadRate') { form.requestSubmit(); return; }

        const fields = [...form.querySelectorAll('input, select')].filter(el => !el.disabled && el.offsetParent !== null);
        const next = fields[fields.indexOf(t) + 1];
        if (next) { next.focus(); if (next.select) next.select(); }
        else form.requestSubmit();
    });

    form.addEventListener('click', (e) => {
        const chip = e.target.closest('.chip');
        if (!chip) return;
        const input = $(chip.closest('.chips').dataset.target);
        if (input) { input.value = chip.dataset.v; calcularPrecios(); }
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initProductForm);
} else {
    initProductForm();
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
    if (inputs.icoTotal < 0)                           { notify('El ICO no puede ser negativo', 'error'); return; }
    const { rows: codeRows, error: codeError } = readCodeRows();
    if (codeError) { notify(codeError, 'error'); return; }
    if (!requireOnline()) return;

    const r             = calcPrices(inputs);
    const purchasePrice = Math.round(r.costoUnitario);
    const salePrice     = r.precioVentaFinal;
    const icoUnit       = Math.round(r.icoUnidad * 100) / 100;   // ICO por unidad, en pesos

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Guardando...'; }

    try {
        // ── EDICIÓN DE ÍTEM EN CARRITO ───────────────────────────────────
        const idx = parseInt(editIndex);
        if (isEdit && !isNaN(idx) && cart[idx]) {
            const item      = cart[idx];
            const productId = item.productId;

            // Presentaciones sin código: toman el código interno del producto
            const internal = inventory.find(p => p.id === productId)?.internal_code ?? item.internalCode;
            if (codeRows.some(r => !r.code) && internal == null) {
                notify('Este producto aún no tiene código interno: escribe el código de la presentación', 'error'); return;
            }
            const finalRows = internal == null ? codeRows : resolveCodes(codeRows, internal);
            const codesMsg = validateCodes(barcode, finalRows, productId);
            if (codesMsg) { notify(codesMsg, 'error'); return; }

            item.name          = name;
            item.purchasePrice = purchasePrice;
            item.salePrice     = salePrice;
            item.hasIva        = inputs.ivaRate > 0;
            item.ivaRate       = inputs.ivaRate;
            item.extraTaxRate  = inputs.extraTaxRate;
            item.icoUnit       = icoUnit;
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
                    const saved = await syncCodes(productId, finalRows);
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
        const newCodesMsg = validateCodes(barcode, codeRows, null);     // solo los códigos escritos
        if (newCodesMsg) { notify(newCodesMsg, 'error'); return; }

        const newProduct = { name, purchase_price: purchasePrice, sale_price: salePrice, quantity: 0, has_iva: inputs.ivaRate > 0 };
        if (barcode) newProduct.barcode = barcode;

        const { data: created, error } = await sb.from('products').insert(newProduct).select().single();
        if (error) throw error;

        created.codes = [];
        let codesOk = true;
        if (codeRows.length) {
            try {
                // El código interno lo asigna la base al crear: las presentaciones sin código lo usan
                if (codeRows.some(r => !r.code) && created.internal_code == null) {
                    throw new Error('el producto no tiene código interno (falta correr supabase-codigos-productos.sql)');
                }
                const finalRows = resolveCodes(codeRows, created.internal_code);
                const clash = validateCodes(barcode, finalRows, created.id);
                if (clash) throw new Error(clash);
                created.codes = await syncCodes(created.id, finalRows);
            }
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
                                            extraTaxRate: inputs.extraTaxRate, icoUnit, utilidadRate: inputs.utilidadRate });
            renderCart();
        }

    } catch (e) {
        logger.error('Error completo: ' + e.message);
        notify('Error al guardar producto: ' + e.message, 'error');
    } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '💾 Guardar producto'; }
    }
}
