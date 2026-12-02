// ============================================
// SUPPLIERS.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, escapeHtml, requireOnline, copyText } from './utils.js';
import { sb, suppliers, setCurrentSupplier, currentSupplier, credit, returnTarget, resetReturnTarget } from './config.js';
import { saveSession } from './session.js';

const byName = (a, b) => String(a.name).localeCompare(String(b.name));
const norm   = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// ============================================
// DATOS DE CONTACTO (llamar, WhatsApp, correo)
// ============================================

/** Número listo para `tel:` (solo dígitos y el + inicial). */
const telHref = (phone) => 'tel:' + String(phone ?? '').replace(/[^\d+]/g, '');

/** Enlace de WhatsApp. Celulares colombianos (10 dígitos que empiezan por 3) y números con
 *  indicativo (+…). Si el número no sirve para WhatsApp (p. ej. un fijo) devuelve null. */
function whatsappHref(phone) {
    const raw    = String(phone ?? '').trim();
    const digits = raw.replace(/\D/g, '');
    let n = null;
    if (/^3\d{9}$/.test(digits))        n = '57' + digits;
    else if (/^573\d{9}$/.test(digits)) n = digits;
    else if (raw.startsWith('+') && digits.length >= 8 && digits.length <= 15) n = digits;
    return n ? `https://wa.me/${n}` : null;
}

const mailHref = (email) => 'mailto:' + String(email ?? '').trim();

/** ¿La base de datos ya tiene la columna payment_terms? (la crea supabase-devoluciones-credito.sql) */
const termsSupported = () => suppliers.length === 0 || 'payment_terms' in suppliers[0];
const TERMS_LABEL = { contado: 'Contado', credito: 'Crédito' };

// ============================================
// SALDO A FAVOR CON EL PROVEEDOR
// ============================================
// Lo que queda a favor por devoluciones (de contado) menos lo que ya se usó para pagar facturas.

/** Carga el saldo a favor del proveedor (por defecto el elegido) y avisa a la pantalla. */
export async function cargarSaldoProveedor(supplierId = currentSupplier?.id) {
    credit.supplierId = supplierId || null;
    credit.balance    = 0;
    if (!supplierId) { window.dispatchEvent(new Event('credit-changed')); renderSupplierCard(); return; }

    try {
        const { data, error } = await sb.from('supplier_credits').select('amount')
            .eq('supplier_id', supplierId).in('kind', ['saldo', 'aplicado']);
        if (error) throw error;
        if (credit.supplierId === supplierId) {
            credit.balance = Math.max(0, (data || []).reduce((acc, r) => acc + Number(r.amount || 0), 0));
        }
    } catch (e) {
        logger.warn('Saldo a favor no disponible (¿falta supabase-devoluciones-credito.sql?): ' + e.message);
    }
    if (credit.supplierId === supplierId) {
        renderSupplierCard();
        window.dispatchEvent(new Event('credit-changed'));
    }
}

/** Guarda el proveedor; si la base aún no tiene `payment_terms`, reintenta sin esa columna. */
async function saveRow(run, payload) {
    let res = await run(payload);
    if (res.error && 'payment_terms' in payload && /payment_terms/i.test(res.error.message || '')) {
        const { payment_terms, ...rest } = payload;
        notify('Falta ejecutar supabase-devoluciones-credito.sql para guardar la forma de pago', 'error');
        res = await run(rest);
    }
    return res;
}

// ============================================
// CARGAR PROVEEDORES
// ============================================

/** Descarga los proveedores. Lanza el error si falla (quien llama decide qué hacer). */
export async function cargarProveedores() {
    const { data, error } = await sb.from('suppliers').select('*').order('name');
    if (error) throw error;

    suppliers.length = 0;
    suppliers.push(...(data || []).sort(byName));

    // El proveedor de la recepción en curso se guardó en el navegador: si alguien lo editó
    // desde otro equipo, se toman los datos al día.
    if (currentSupplier) {
        const fresh = suppliers.find(s => s.id === currentSupplier.id);
        if (fresh) { setCurrentSupplier(fresh); renderSupplierCard(); }
        cargarSaldoProveedor();
    }
    return suppliers;
}

// ============================================
// MODAL DE PROVEEDORES
// ============================================

/** Abre el modal. Si se pasa un proveedor, se abre directamente editándolo. */
export function openSupplierModal(supplierToEdit) {
    const modal = $('supplierModal');
    if (!modal) return;

    modal.classList.add('active');
    const search = $('searchSupplier');
    if (search) search.value = '';
    renderSuppliers();

    // El onclick del HTML puede mandar el evento como primer argumento: solo vale un proveedor
    if (supplierToEdit && supplierToEdit.id !== undefined && supplierToEdit.name !== undefined) {
        startSupplierEdit(supplierToEdit);
    } else {
        stopSupplierEdit();
        setTimeout(() => search?.focus(), 100);
    }
}

export function closeSupplierModal() {
    const modal = $('supplierModal');
    if (modal) modal.classList.remove('active');
    stopSupplierEdit();
}

// ============================================
// RENDERIZADO DE LISTA
// ============================================

let supplierSearchTimeout = null;

const ICON = (id) => `<svg class="i"><use href="#${id}"/></svg>`;

export function renderSuppliers() {
    const list = $('suppliersList');
    if (!list) return;

    clearTimeout(supplierSearchTimeout);
    supplierSearchTimeout = setTimeout(() => {
        const search   = norm($('searchSupplier')?.value);
        const filtered = suppliers.filter(s => norm(s.name).includes(search) || norm(s.nit).includes(search));

        const count = $('suppliersCount');
        if (count) count.textContent = `${filtered.length} de ${suppliers.length}`;

        const fragment = document.createDocumentFragment();

        if (filtered.length === 0) {
            const empty = document.createElement('div');
            empty.className   = 'supplier-empty';
            empty.textContent = suppliers.length === 0 ? 'Aún no hay proveedores' : 'Sin resultados';
            fragment.appendChild(empty);
        }

        filtered.forEach(s => {
            const div = document.createElement('div');
            div.className = 'supplier-item';
            if (currentSupplier && currentSupplier.id === s.id) div.classList.add('selected');
            if (editingId && editingId === s.id) div.classList.add('editing');

            const wa = whatsappHref(s.contact_phone);
            div.innerHTML = `
                <div class="si-info">
                    <div class="supplier-name">${escapeHtml(s.name)}${s.payment_terms === 'credito' ? ' <span class="terms-tag credito">Crédito</span>' : ''}</div>
                    ${(s.nit || s.contact_phone || s.email) ? `<div class="supplier-phone">${[
                        s.nit           ? 'NIT ' + escapeHtml(s.nit) : '',
                        s.contact_phone ? escapeHtml(s.contact_phone) : '',
                        s.email         ? escapeHtml(s.email) : ''
                    ].filter(Boolean).join(' · ')}</div>` : ''}
                </div>
                <div class="si-actions">
                    ${s.contact_phone ? `<a class="btn-icon sm" data-action="call" href="${escapeHtml(telHref(s.contact_phone))}" title="Llamar" aria-label="Llamar a ${escapeHtml(s.name)}">${ICON('i-phone')}</a>` : ''}
                    ${wa ? `<a class="btn-icon sm" data-action="whatsapp" href="${escapeHtml(wa)}" target="_blank" rel="noopener" title="WhatsApp" aria-label="WhatsApp">${ICON('i-message')}</a>` : ''}
                    ${s.email ? `<button type="button" class="btn-icon sm" data-action="copy-email" title="Copiar correo" aria-label="Copiar correo">${ICON('i-copy')}</button>` : ''}
                    <button type="button" class="btn-icon sm" data-action="edit" title="Editar proveedor" aria-label="Editar ${escapeHtml(s.name)}">${ICON('i-pencil')}</button>
                </div>
            `;

            div.onclick = (e) => {
                const act = e.target.closest('[data-action]')?.dataset.action;
                if (act === 'copy-email') { copyText(s.email, 'Correo copiado'); return; }
                if (act === 'edit')       { startSupplierEdit(s); return; }
                if (act) return;                 // llamar / WhatsApp: el enlace actúa solo, sin seleccionar
                selectSupplier(s);
            };
            fragment.appendChild(div);
        });

        list.innerHTML = '';
        list.appendChild(fragment);
    }, 150);
}

// ============================================
// SELECCIONAR PROVEEDOR
// ============================================

export function selectSupplier(supplier) {
    setCurrentSupplier(supplier);

    // Otro proveedor: el saldo a favor se vuelve a consultar y la devolución "de esta factura" ya no aplica
    credit.apply = false;
    if (returnTarget.mode === 'esta') { resetReturnTarget(); window.dispatchEvent(new Event('return-target-changed')); }
    cargarSaldoProveedor(supplier.id);

    const display = $('supplierDisplay');
    if (display) display.value = supplier.name;

    renderSupplierCard();
    closeSupplierModal();
    saveSession();
}

// ============================================
// TARJETA DEL PROVEEDOR (en la pantalla de recepción)
// ============================================
// Muestra los datos del proveedor elegido con acciones rápidas: llamar, WhatsApp,
// copiar teléfono/correo, escribir un correo y editar.

export function renderSupplierCard() {
    const card = $('supplierCard');
    if (!card) return;
    const s = currentSupplier;

    if (!s) {
        card.classList.add('empty');
        card.innerHTML = `
            <div class="sc-empty">
                ${ICON('i-truck')}
                <span>Aún no eliges proveedor</span>
                <button type="button" class="btn-link" data-action="pick">Elegir proveedor</button>
            </div>`;
        return;
    }

    card.classList.remove('empty');
    const wa = whatsappHref(s.contact_phone);

    card.innerHTML = `
        <div class="sc-head">
            <div class="sc-id">
                <span class="sc-kicker">Proveedor</span>
                <strong class="sc-name">${escapeHtml(s.name)}${s.payment_terms ? ` <span class="terms-tag ${escapeHtml(s.payment_terms)}">${escapeHtml(TERMS_LABEL[s.payment_terms] || '')}</span>` : ''}</strong>
                ${s.nit ? `<span class="sc-nit">NIT ${escapeHtml(s.nit)}
                    <button type="button" class="sc-mini" data-action="copy-nit" title="Copiar NIT" aria-label="Copiar NIT">${ICON('i-copy')}</button></span>` : ''}
            </div>
            <button type="button" class="btn-icon" data-action="edit" title="Editar datos del proveedor" aria-label="Editar proveedor">${ICON('i-pencil')}</button>
        </div>

        <div class="sc-row">
            ${s.contact_phone ? `
                <span class="sc-val">${escapeHtml(s.contact_phone)}</span>
                <span class="sc-btns">
                    <a class="chip-btn primary" href="${escapeHtml(telHref(s.contact_phone))}" title="Llamar a ${escapeHtml(s.name)}">${ICON('i-phone')}Llamar</a>
                    ${wa ? `<a class="chip-btn icon" href="${escapeHtml(wa)}" target="_blank" rel="noopener" title="Abrir WhatsApp" aria-label="Abrir WhatsApp">${ICON('i-message')}</a>` : ''}
                    <button type="button" class="chip-btn icon" data-action="copy-phone" title="Copiar teléfono" aria-label="Copiar teléfono">${ICON('i-copy')}</button>
                </span>` : `
                <span class="sc-val none">Sin teléfono</span>
                <span class="sc-btns"><button type="button" class="chip-btn" data-action="edit">Agregar</button></span>`}
        </div>

        <div class="sc-row">
            ${s.email ? `
                <span class="sc-val" title="${escapeHtml(s.email)}">${escapeHtml(s.email)}</span>
                <span class="sc-btns">
                    <button type="button" class="chip-btn primary" data-action="copy-email" title="Copiar correo">${ICON('i-copy')}Copiar</button>
                    <a class="chip-btn icon" href="${escapeHtml(mailHref(s.email))}" title="Escribir un correo" aria-label="Escribir un correo">${ICON('i-send')}</a>
                </span>` : `
                <span class="sc-val none">Sin correo</span>
                <span class="sc-btns"><button type="button" class="chip-btn" data-action="edit">Agregar</button></span>`}
        </div>`;
}

function initSupplierCard() {
    const card = $('supplierCard');
    if (!card) return;
    renderSupplierCard();

    card.addEventListener('click', (e) => {
        const act = e.target.closest('[data-action]')?.dataset.action;
        const s   = currentSupplier;
        if (act === 'pick') { openSupplierModal(); return; }
        if (!s || !act) return;                       // llamar / WhatsApp / escribir: enlaces normales
        if (act === 'edit')       openSupplierModal(s);
        if (act === 'copy-phone') copyText(s.contact_phone, 'Teléfono copiado');
        if (act === 'copy-email') copyText(s.email, 'Correo copiado');
        if (act === 'copy-nit')   copyText(s.nit, 'NIT copiado');
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSupplierCard);
} else {
    initSupplierCard();
}

// ============================================
// CREAR / EDITAR PROVEEDOR
// ============================================
// El mismo formulario sirve para las dos cosas: con `editingId` se actualiza el proveedor
// existente (sin seleccionarlo); sin él, se crea uno nuevo y queda seleccionado.

let editingId = null;

const FORM_FIELDS = ['newSupplierName', 'newSupplierNit', 'newSupplierPhone', 'newSupplierEmail'];

function clearCreateForm() {
    FORM_FIELDS.forEach(id => { const el = $(id); if (el) el.value = ''; });
    const terms = $('newSupplierTerms'); if (terms) terms.value = 'contado';
}

function paintForm() {
    const editing = !!editingId;
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('supplierFormTitle', editing ? 'Editar proveedor' : 'Nuevo proveedor');
    set('saveSupplierBtn',   editing ? 'Guardar cambios' : 'Crear proveedor');
    set('supplierFormHint',  editing ? 'Los cambios se guardan en el proveedor, no en esta recepción.'
                                     : 'Al crearlo queda seleccionado para esta recepción.');
    const cancel = $('cancelSupplierEditBtn');
    if (cancel) cancel.hidden = !editing;
    $('supplierForm')?.classList.toggle('is-editing', editing);
    const tf = $('supplierTermsField'); if (tf) tf.hidden = !termsSupported();   // la columna aún no existe
}

function startSupplierEdit(s) {
    editingId = s.id;
    $('newSupplierName').value  = s.name ?? '';
    $('newSupplierNit').value   = s.nit ?? '';
    $('newSupplierPhone').value = s.contact_phone ?? '';
    $('newSupplierEmail').value = s.email ?? '';
    const termsSel = $('newSupplierTerms'); if (termsSel) termsSel.value = s.payment_terms === 'credito' ? 'credito' : 'contado';
    paintForm();
    renderSuppliers();
    setTimeout(() => $('newSupplierName')?.focus(), 100);
}

function stopSupplierEdit() {
    if (!editingId && !$('supplierForm')?.classList.contains('is-editing')) return;
    editingId = null;
    clearCreateForm();
    paintForm();
    renderSuppliers();
}

export function cancelSupplierEdit() { stopSupplierEdit(); }

export async function guardarProveedor() {
    const nameInput  = $('newSupplierName');
    const phoneInput = $('newSupplierPhone');
    const nitInput   = $('newSupplierNit');
    const emailInput = $('newSupplierEmail');
    const saveBtn    = $('saveSupplierBtn');

    if (!nameInput) { logger.error('Input de nombre no encontrado'); return; }
    if (saveBtn?.disabled) return;                       // evita doble clic / doble Enter

    const name          = nameInput.value.trim();
    const contact_phone = phoneInput?.value.trim() || '';
    const nit           = nitInput?.value.trim() || '';
    const email         = emailInput?.value.trim() || '';
    const isEdit        = !!editingId;
    const payment_terms = $('newSupplierTerms')?.value === 'credito' ? 'credito' : 'contado';

    if (!name) { notify('Escribe el nombre de la empresa', 'error'); nameInput.focus(); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        notify('El correo no parece válido', 'error'); emailInput.focus(); return;
    }

    // Evitar duplicados (sin distinguir mayúsculas/tildes)
    const nitKey = nit.replace(/[^0-9A-Za-z]/g, '').toLowerCase();
    const dup = suppliers.find(s => s.id !== editingId && (norm(s.name) === norm(name) ||
        (nitKey && String(s.nit ?? '').replace(/[^0-9A-Za-z]/g, '').toLowerCase() === nitKey)));
    if (dup) {
        if (isEdit) { notify(`Ya existe otro proveedor con ese nombre o NIT (${dup.name})`, 'error'); return; }
        clearCreateForm();
        notify('Ese proveedor ya existe, quedó seleccionado');
        selectSupplier(dup);
        return;
    }

    if (!requireOnline()) return;

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = isEdit ? 'Guardando...' : 'Creando...'; }

    try {
        if (isEdit) {
            // Al editar, un campo vacío se borra (null)
            const fields = { name, contact_phone: contact_phone || null, nit: nit || null, email: email || null };
            if (termsSupported()) fields.payment_terms = payment_terms;
            const { data, error } = await saveRow(p => sb.from('suppliers').update(p).eq('id', editingId).select().single(), fields);
            if (error) throw error;

            const i = suppliers.findIndex(s => s.id === data.id);
            if (i !== -1) suppliers[i] = data; else suppliers.push(data);
            suppliers.sort(byName);

            if (currentSupplier && currentSupplier.id === data.id) {
                setCurrentSupplier(data);
                const display = $('supplierDisplay');
                if (display) display.value = data.name;
                saveSession();
            }
            renderSupplierCard();
            notify('✅ Proveedor actualizado');
            stopSupplierEdit();
            return;
        }

        const newSupplier = { name };
        if (contact_phone) newSupplier.contact_phone = contact_phone;
        if (nit)           newSupplier.nit           = nit;
        if (email)         newSupplier.email         = email;

        if (termsSupported()) newSupplier.payment_terms = payment_terms;

        const { data, error } = await saveRow(p => sb.from('suppliers').insert(p).select().single(), newSupplier);
        if (error) throw error;

        notify('✅ Proveedor creado exitosamente');

        clearCreateForm();

        suppliers.push(data);
        suppliers.sort(byName);

        selectSupplier(data);

    } catch (e) {
        logger.error('Error guardando proveedor: ' + e.message);
        notify('Error al guardar proveedor: ' + e.message, 'error');
    } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = editingId ? 'Guardar cambios' : 'Crear proveedor'; }
    }
}
