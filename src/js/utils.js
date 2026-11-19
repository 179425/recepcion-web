// ============================================
// UTILS.JS - MÓDULO BASE (sin dependencias)
// ============================================
// No importa nada de otros módulos del proyecto. Las dependencias que crearían
// ciclos (OfflineManager, cargarHistorial) se inyectan con setters desde main.js
// y history.js.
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

// ── Vibración (no-op en escritorio) ─────────────────────────────────────────
export function vibrate(pattern) {
    try { if ('vibrate' in navigator) navigator.vibrate(pattern); } catch { /* nada */ }
}

// ── Badge de sincronización ─────────────────────────────────────────────────
// OfflineManager se inyecta desde main.js con setOfflineManager().
let _offlineManager = null;
export function setOfflineManager(om) { _offlineManager = om; }

export function updateSyncBadge() {
    try {
        const syncButton = $('syncButton');
        const badge      = $('syncBadge');
        if (!syncButton || !badge || !_offlineManager) return;

        const stats = _offlineManager.getCacheStats();
        const totalPending = (stats.pendingReceptions || 0) + (stats.pendingProducts || 0) + (stats.pendingSuppliers || 0);

        if (totalPending > 0) {
            syncButton.style.display = 'block';
            badge.textContent = totalPending;
            badge.dataset.kind = stats.pendingProducts > 0 ? 'products'
                               : stats.pendingSuppliers > 0 ? 'suppliers' : 'receptions';
        } else {
            syncButton.style.display = 'none';
        }
    } catch (error) {
        logger.error('Error en updateSyncBadge: ' + error.message);
    }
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
