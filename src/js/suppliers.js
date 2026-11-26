// ============================================
// SUPPLIERS.JS - MÓDULO ES6
// ============================================
import { $, logger, notify, escapeHtml, requireOnline } from './utils.js';
import { sb, suppliers, setCurrentSupplier, currentSupplier } from './config.js';
import { saveSession } from './session.js';

const byName = (a, b) => String(a.name).localeCompare(String(b.name));
const norm   = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// ============================================
// CARGAR PROVEEDORES
// ============================================

/** Descarga los proveedores. Lanza el error si falla (quien llama decide qué hacer). */
export async function cargarProveedores() {
    const { data, error } = await sb.from('suppliers').select('*').order('name');
    if (error) throw error;

    suppliers.length = 0;
    suppliers.push(...(data || []).sort(byName));
    return suppliers;
}

// ============================================
// MODAL DE PROVEEDORES
// ============================================

export function openSupplierModal() {
    const modal = $('supplierModal');
    if (!modal) return;

    modal.classList.add('active');
    const search = $('searchSupplier');
    if (search) search.value = '';
    renderSuppliers();
    setTimeout(() => search?.focus(), 100);
}

export function closeSupplierModal() {
    const modal = $('supplierModal');
    if (modal) modal.classList.remove('active');
}

// ============================================
// RENDERIZADO DE LISTA
// ============================================

let supplierSearchTimeout = null;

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
            div.onclick = () => selectSupplier(s);

            div.innerHTML = `
                <div class="supplier-name">${escapeHtml(s.name)}</div>
                ${(s.nit || s.contact_phone || s.email) ? `<div class="supplier-phone">${[
                    s.nit           ? 'NIT ' + escapeHtml(s.nit) : '',
                    s.contact_phone ? '📞 ' + escapeHtml(s.contact_phone) : '',
                    s.email         ? '✉ ' + escapeHtml(s.email) : ''
                ].filter(Boolean).join(' · ')}</div>` : ''}
            `;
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

    const display = $('supplierDisplay');
    if (display) display.value = supplier.name;

    closeSupplierModal();
    saveSession();
}

// ============================================
// CREAR PROVEEDOR
// ============================================

function clearCreateForm() {
    ['newSupplierName', 'newSupplierNit', 'newSupplierPhone', 'newSupplierEmail']
        .forEach(id => { const el = $(id); if (el) el.value = ''; });
}

export async function crearProveedor() {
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

    if (!name) { notify('Escribe el nombre de la empresa', 'error'); nameInput.focus(); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        notify('El correo no parece válido', 'error'); emailInput.focus(); return;
    }

    // Evitar duplicados (sin distinguir mayúsculas/tildes): se selecciona el existente
    const nitKey = nit.replace(/[^0-9A-Za-z]/g, '').toLowerCase();
    const dup = suppliers.find(s => norm(s.name) === norm(name) ||
        (nitKey && String(s.nit ?? '').replace(/[^0-9A-Za-z]/g, '').toLowerCase() === nitKey));
    if (dup) {
        clearCreateForm();
        notify('Ese proveedor ya existe, quedó seleccionado');
        selectSupplier(dup);
        return;
    }

    if (!requireOnline()) return;

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Creando...'; }

    try {
        const newSupplier = { name };
        if (contact_phone) newSupplier.contact_phone = contact_phone;
        if (nit)           newSupplier.nit           = nit;
        if (email)         newSupplier.email         = email;

        const { data, error } = await sb.from('suppliers').insert(newSupplier).select().single();
        if (error) throw error;

        notify('✅ Proveedor creado exitosamente');

        clearCreateForm();

        suppliers.push(data);
        suppliers.sort(byName);

        selectSupplier(data);

    } catch (e) {
        logger.error('Error creando proveedor: ' + e.message);
        notify('Error al crear proveedor: ' + e.message, 'error');
    } finally {
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Crear proveedor'; }
    }
}
