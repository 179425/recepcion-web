// ============================================
// UTILS.JS - MÓDULO BASE (sin dependencias)
// ============================================
// No importa nada de otros módulos del proyecto. La única dependencia que
// crearía un ciclo (cargarHistorial) se inyecta con setCargarHistorial()
// desde history.js.
// ============================================

// ── Logging ─────────────────────────────────────────────────────────────────
// info/success solo en desarrollo (npm run dev); warn/error siempre.
const DEV = !!import.meta.env?.DEV;

export const logger = {
    info:    (msg) => { if (DEV) console.log('ℹ️',  msg); },
    success: (msg) => { if (DEV) console.log('✅', msg); },
    error:   (msg) => console.error('❌', msg),
    warn:    (msg) => console.warn('⚠️',  msg)
};

// ── Atajo getElementById ────────────────────────────────────────────────────
export function $(id) {
    const element = document.getElementById(id);
    if (!element) logger.warn(`Elemento no encontrado: ${id}`);
    return element;
}

// ── Escapar HTML ────────────────────────────────────────────────────────────
// Todo texto que venga de la base de datos o del usuario (nombres, facturas,
// teléfonos) debe pasar por aquí antes de insertarse con innerHTML.
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
}

// ── Fecha local (YYYY-MM-DD) ────────────────────────────────────────────────
// input.valueAsDate usa UTC: en Colombia, después de las 7 pm mostraba "mañana".
export function todayLocalISO() {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
}

// ── Notificaciones ──────────────────────────────────────────────────────────
let _notifyTimer = null;

export function notify(msg, type = 'success') {
    const box = $('msgBox');
    if (!box) return;

    box.textContent = msg;
    box.classList.toggle('error', type === 'error');
    box.classList.add('show');

    // Cancelar el temporizador anterior: si no, un aviso nuevo se ocultaba
    // antes de tiempo por el timeout del aviso previo.
    clearTimeout(_notifyTimer);
    _notifyTimer = setTimeout(() => box.classList.remove('show'), 3500);
}

// ── Conexión ────────────────────────────────────────────────────────────────
// La app necesita internet para funcionar. Antes de escribir en la base de
// datos se comprueba y, si no hay red, se avisa en vez de fallar a medias.
export function requireOnline() {
    if (navigator.onLine) return true;
    notify('🔴 Sin conexión a internet. Intenta de nuevo cuando vuelva la red.', 'error');
    return false;
}

// ── Navegación entre vistas ─────────────────────────────────────────────────
// cargarHistorial lo registra history.js con setCargarHistorial().
let _cargarHistorial = null;
export function setCargarHistorial(fn) { _cargarHistorial = fn; }

export function switchView(view) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.tab').forEach(t => {
        t.classList.remove('active');
        t.setAttribute('aria-selected', 'false');
    });

    const isHistory = view === 'historial';
    $(isHistory ? 'viewHistorial' : 'viewRecepcion')?.classList.add('active');
    const tab = $(isHistory ? 'tabHistorial' : 'tabRecepcion');
    if (tab) { tab.classList.add('active'); tab.setAttribute('aria-selected', 'true'); }

    if (isHistory && _cargarHistorial) _cargarHistorial(true);
}

/** Código interno consecutivo con ceros a la izquierda: 12 → "00012". */
export function formatInternalCode(n) {
    return n === null || n === undefined || n === '' ? '' : String(n).padStart(5, '0');
}
