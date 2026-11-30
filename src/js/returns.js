// ============================================
// RETURNS.JS - DEVOLUCIONES AL PROVEEDOR
// ============================================
// Modal para agregar productos vencidos o averiados que se devuelven al proveedor.
// Cada devolución aparece como tarjeta en la recepción (cart.js), descuenta su valor del
// total a pagar y, si se deja marcado, también sale del inventario al confirmar.
import { $, notify, escapeHtml, formatInternalCode, money } from './utils.js';
import { inventory, returns } from './config.js';
import { agregarDevolucion } from './cart.js';
import { findByCode } from './products.js';
import { unitCostWithTax } from './pricing.js';

const norm = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const REASONS = { vencido: 'vencido', averiado: 'averiado' };

let reason = 'vencido';
let searchTimer = null;

function paintReason() {
    document.querySelectorAll('#returnModal [data-reason]').forEach(b =>
        b.classList.toggle('on', b.dataset.reason === reason));
}

function paintCount() {
    const el = $('returnAddedCount');
    if (el) el.textContent = returns.length === 0 ? 'Aún no hay devoluciones' :
        `${returns.length} ${returns.length === 1 ? 'producto agregado' : 'productos agregados'}`;
}

export function openReturnModal() {
    const modal = $('returnModal');
    if (!modal) return;
    modal.classList.add('active');
    const input = $('returnSearch');
    if (input) input.value = '';
    paintReason();
    paintCount();
    renderReturnSearch();
    setTimeout(() => input?.focus(), 100);
}

export function closeReturnModal() {
    $('returnModal')?.classList.remove('active');
}

export function setReturnReason(value) {
    reason = REASONS[value] || 'vencido';
    paintReason();
    renderReturnSearch();
}

function addProduct(product, qty = 1) {
    const line = agregarDevolucion(product.id, reason, qty);
    if (!line) return;
    notify(`↩ ${product.name}: ${reason}${line.qty > 1 ? ' ×' + line.qty : ''}`);
    paintCount();
    const input = $('returnSearch');
    if (input) { input.value = ''; input.focus(); }
    renderReturnSearch();
}

export function renderReturnSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(draw, 80);
}

function draw() {
    const list  = $('returnResults');
    const input = $('returnSearch');
    if (!list || !input) return;

    const tokens = norm(input.value).split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
        list.innerHTML = '<div class="supplier-empty">Escribe el nombre o escanea el código del producto a devolver</div>';
        return;
    }

    const found = inventory.filter(p => {
        const hay = norm(p.name) + ' ' + String(p.barcode ?? '') + ' ' + formatInternalCode(p.internal_code) + ' ' +
            (p.codes || []).map(c => norm(c.code)).join(' ');
        return tokens.every(t => hay.includes(t));
    }).slice(0, 30);

    if (found.length === 0) {
        list.innerHTML = '<div class="supplier-empty">Sin resultados</div>';
        return;
    }

    list.innerHTML = '';
    found.forEach(p => {
        const already = returns.filter(r => r.productId === p.id).reduce((n, r) => n + (Number(r.qty) || 0), 0);
        const div = document.createElement('div');
        div.className = 'supplier-item';
        div.innerHTML = `
            <div class="si-info">
                <div class="supplier-name">${p.internal_code != null ? `<span class="code-chip">${formatInternalCode(p.internal_code)}</span>` : ''}${escapeHtml(p.name)}</div>
                <div class="supplier-phone">Stock ${escapeHtml(p.quantity ?? 0)} · Costo con imp. ${money(unitCostWithTax(p.purchase_price, p.iva_rate, p.extra_tax_rate, p.ico_value))}${already ? ` · <b>ya devuelves ${already}</b>` : ''}</div>
            </div>
            <span class="tag-pack">+ ${reason === 'vencido' ? 'Vencido' : 'Averiado'}</span>`;
        div.onclick = () => addProduct(p);
        list.appendChild(div);
    });
}

// Lector de códigos: Enter con un código exacto (unidad, caja…) agrega esas unidades;
// con una sola coincidencia por nombre, la agrega.
function initReturnSearch() {
    const input = $('returnSearch');
    if (!input) return;
    input.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const code = input.value.trim();
        if (!code) return;

        const hit = findByCode(code);
        if (hit) { addProduct(hit.product, hit.units); return; }

        const items = $('returnResults')?.querySelectorAll('.supplier-item') || [];
        if (items.length === 1) items[0].click();
        else notify('Elige el producto de la lista', 'error');
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initReturnSearch);
} else {
    initReturnSearch();
}
