// ============================================
// RETURNS.JS - DEVOLUCIONES AL PROVEEDOR
// ============================================
// Modal para agregar productos vencidos o averiados que se devuelven al proveedor.
// Cada devolución aparece como tarjeta en la recepción (cart.js), descuenta su valor del
// total a pagar y, si se deja marcado, también sale del inventario al confirmar.
import { $, notify, escapeHtml, formatInternalCode, money } from './utils.js';
import { sb, inventory, returns, suppliers, currentSupplier, returnTarget } from './config.js';
import { agregarDevolucion, canUseCurrentInvoice, targetValid, targetLabel, renderCart } from './cart.js';
import { saveSession } from './session.js';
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

// ============================================
// DESTINO: ¿a dónde va el valor de la devolución?
// ============================================
// Contado → se elige el proveedor y el valor queda como SALDO A FAVOR (o se descuenta de esta factura).
// Crédito → se elige la FACTURA que se afecta (una ya registrada, o la que se está recibiendo).

const ESTA = '__esta__';
const invoiceCache = new Map();     // supplierId → facturas del proveedor
const supplierById = (id) => suppliers.find(x => String(x.id) === String(id));
const termsOf = (sup) => sup?.payment_terms === 'credito' ? 'credito' : 'contado';

/** Facturas ya registradas del proveedor, con su valor neto (descontando notas ya aplicadas). */
async function loadInvoices(supplierId) {
    if (invoiceCache.has(supplierId)) return invoiceCache.get(supplierId);
    let list = [];
    try {
        const { data, error } = await sb.from('receptions')
            .select('id, invoice_number, created_at, total_amount')
            .eq('supplier_id', supplierId).order('created_at', { ascending: false }).limit(60);
        if (error) throw error;
        list = (data || []).map(r => ({ ...r, net: Number(r.total_amount) || 0 }));

        // Notas crédito ya aplicadas a esas facturas (si la tabla aún no existe, se ignora)
        const { data: notes, error: e2 } = await sb.from('supplier_credits')
            .select('reception_id, amount').eq('supplier_id', supplierId).eq('kind', 'factura');
        if (!e2 && notes) {
            const by = new Map();
            notes.forEach(n => by.set(String(n.reception_id), (by.get(String(n.reception_id)) || 0) + Number(n.amount || 0)));
            list.forEach(r => { r.net = Math.max(r.net - (by.get(String(r.id)) || 0), 0); });
        }
    } catch (e) {
        notify('No se pudieron cargar las facturas del proveedor', 'error');
        return [];
    }
    invoiceCache.set(supplierId, list);
    return list;
}
export const clearInvoiceCache = () => invoiceCache.clear();

const fmtDate = (d) => new Date(d).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });

function commit() {
    saveSession?.();
    renderCart();
    paintDest();
}

function setTarget(patch) {
    Object.assign(returnTarget, patch);
    commit();
}

/** Elige proveedor: define su forma de pago y un destino por defecto. */
async function pickSupplier(id) {
    const sup = supplierById(id);
    if (!sup) { Object.assign(returnTarget, { mode: null, supplierId: null, supplierName: '', receptionId: null, invoiceNumber: '' }); commit(); return; }
    const terms = termsOf(sup);
    Object.assign(returnTarget, { supplierId: sup.id, supplierName: sup.name, terms, receptionId: null, invoiceNumber: '' });
    if (terms === 'contado') returnTarget.mode = 'saldo';
    else returnTarget.mode = (currentSupplier?.id === sup.id && canUseCurrentInvoice()) ? 'esta' : null;
    commit();
    await paintInvoices();
}

function pickTerms(terms) {
    if (!returnTarget.supplierId) return;
    returnTarget.terms = terms;
    if (terms === 'contado') { returnTarget.mode = 'saldo'; returnTarget.receptionId = null; returnTarget.invoiceNumber = ''; }
    else { returnTarget.mode = (currentSupplier?.id === returnTarget.supplierId && canUseCurrentInvoice()) ? 'esta' : null; }
    commit();
    paintInvoices();
}

function pickMode(mode) {
    if (mode === 'esta' && !(currentSupplier?.id === returnTarget.supplierId && canUseCurrentInvoice())) {
        notify('Para descontar de esta factura, primero agrega productos del mismo proveedor', 'error');
        return;
    }
    setTarget({ mode, receptionId: null, invoiceNumber: '' });
}

async function pickInvoice(value) {
    if (value === ESTA)  { setTarget({ mode: 'esta', receptionId: null, invoiceNumber: '' }); return; }
    if (!value)          { setTarget({ mode: null,   receptionId: null, invoiceNumber: '' }); return; }
    const inv = (await loadInvoices(returnTarget.supplierId)).find(r => String(r.id) === String(value));
    setTarget({ mode: 'factura', receptionId: inv?.id ?? null, invoiceNumber: inv?.invoice_number ?? '' });
}

async function paintInvoices() {
    const sel = $('retInvoice');
    if (!sel || returnTarget.terms !== 'credito' || !returnTarget.supplierId) return;
    const supId = returnTarget.supplierId;
    sel.innerHTML = '<option value="">Cargando facturas…</option>';
    const list = await loadInvoices(supId);
    if (supId !== returnTarget.supplierId) return;      // cambió de proveedor mientras cargaba

    const canHere = currentSupplier?.id === supId && canUseCurrentInvoice();
    sel.innerHTML =
        `<option value="">${list.length || canHere ? 'Elige la factura…' : 'Este proveedor no tiene facturas registradas'}</option>` +
        (canHere ? `<option value="${ESTA}">Esta factura (la que estoy recibiendo)</option>` : '') +
        list.map(r => `<option value="${escapeHtml(r.id)}">#${escapeHtml(r.invoice_number)} · ${fmtDate(r.created_at)} · ${money(r.net)}</option>`).join('');
    sel.value = returnTarget.mode === 'esta' ? ESTA : (returnTarget.receptionId ? String(returnTarget.receptionId) : '');
}

/** Pinta los controles según el destino actual. */
export function paintDest() {
    const t = returnTarget;
    const supSel = $('retSupplier');
    if (supSel) {
        supSel.innerHTML = '<option value="">Elige el proveedor…</option>' +
            suppliers.map(x => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.name)}</option>`).join('');
        supSel.value = t.supplierId ? String(t.supplierId) : '';
    }
    document.querySelectorAll('#retTerms [data-terms]').forEach(b => b.classList.toggle('on', !!t.supplierId && b.dataset.terms === t.terms));
    document.querySelectorAll('#retMode [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === t.mode));

    const credito = t.terms === 'credito';
    if ($('retContadoBox')) $('retContadoBox').hidden = credito || !t.supplierId;
    if ($('retCreditoBox')) $('retCreditoBox').hidden = !credito || !t.supplierId;

    const sum = $('retDestSummary');
    if (sum) {
        const ok = targetValid();
        sum.className = 'rd-summary ' + (ok ? 'ok' : 'warn');
        sum.textContent = ok ? '→ ' + targetLabel()
            : (t.supplierId ? (credito ? 'Elige la factura que se afecta' : 'Elige a dónde va el valor') : 'Elige el proveedor para continuar');
    }
    const input = $('returnSearch');
    if (input) { input.disabled = !targetValid(); input.placeholder = targetValid() ? 'Buscar o escanear producto…' : 'Primero elige el destino de la devolución'; }
    draw();
}

function initDest() {
    $('retSupplier')?.addEventListener('change', (e) => pickSupplier(e.target.value));
    $('retTerms')?.addEventListener('click', (e) => { const b = e.target.closest('[data-terms]'); if (b) pickTerms(b.dataset.terms); });
    $('retMode')?.addEventListener('click',  (e) => { const b = e.target.closest('[data-mode]');  if (b) pickMode(b.dataset.mode); });
    $('retInvoice')?.addEventListener('change', (e) => pickInvoice(e.target.value));
    window.addEventListener('open-return-dest', openReturnModal);
    window.addEventListener('return-target-changed', () => { if ($('returnModal')?.classList.contains('active')) paintDest(); });
}

export function openReturnModal() {
    const modal = $('returnModal');
    if (!modal) return;
    modal.classList.add('active');
    const input = $('returnSearch');
    if (input) input.value = '';
    paintReason();
    paintCount();

    // Destino por defecto: el proveedor que se está recibiendo (si no se había elegido otro)
    if (!returnTarget.supplierId && currentSupplier) {
        const terms = termsOf(currentSupplier);
        Object.assign(returnTarget, { supplierId: currentSupplier.id, supplierName: currentSupplier.name, terms,
                                       mode: terms === 'contado' ? 'saldo' : null });
        saveSession?.();
    }
    paintDest();
    paintInvoices();
    setTimeout(() => (targetValid() ? input : $('retSupplier'))?.focus(), 100);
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
    if (!targetValid()) { notify('Primero elige el destino de la devolución', 'error'); return; }
    const line = agregarDevolucion(product.id, reason, qty);
    if (!line) return;
    notify(`↩ ${product.name}: ${reason}${line.qty > 1 ? ' ×' + line.qty : ''}`);
    paintCount();
    clearInvoiceCache();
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

function initAll() { initReturnSearch(); initDest(); }
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
} else {
    initAll();
}
