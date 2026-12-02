// ============================================
// MAIN.JS - ORQUESTADOR PRINCIPAL (ES6)
// ============================================
// Único punto de entrada: importa los módulos, expone en window lo que el
// HTML llama con onclick/oninput y arranca la app.
// ============================================
import './styles.css';
import { $, logger, notify, switchView, todayLocalISO } from './js/utils.js';
import { inventory } from './js/config.js';
import { renderCart, agregarAlCarrito, vaciarCarrito } from './js/cart.js';
import { cargarInventario, renderProductSearch, cancelProductSearch,
         openProductModal, closeProductModal,
         calcularPrecios, crearProducto, addCodeRow, findByCode, CODE_KINDS } from './js/products.js';
import { cargarProveedores, openSupplierModal, closeSupplierModal,
         renderSuppliers, guardarProveedor, cancelSupplierEdit, renderSupplierCard, cargarSaldoProveedor } from './js/suppliers.js';
import { openReturnModal, closeReturnModal, setReturnReason, renderReturnSearch } from './js/returns.js';
import { confirmarRecepcion } from './js/reception.js';
import { cargarHistorial, refreshHistorial } from './js/history.js';
import { restoreSession, saveSession } from './js/session.js';

// ============================================
// ESTADO DE CONEXIÓN
// ============================================

function updateConnectionStatus(online) {
    const indicator = $('connectionIndicator');
    if (!indicator) return;
    indicator.textContent = online ? 'En línea' : 'Sin conexión';
    indicator.classList.toggle('offline', !online);
}

function setupConnectionListener() {
    updateConnectionStatus(navigator.onLine);

    window.addEventListener('online', async () => {
        updateConnectionStatus(true);
        notify('🟢 Conexión restaurada');
        await loadDataFromServer();   // refresca inventario y proveedores
    });

    window.addEventListener('offline', () => {
        updateConnectionStatus(false);
        notify('🔴 Sin conexión: no podrás guardar hasta que vuelva internet', 'error');
    });
}

// ============================================
// CARGA DE DATOS CON REINTENTOS
// ============================================

async function loadDataFromServer() {
    const MAX_RETRIES = 3;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
            await Promise.all([cargarProveedores(), cargarInventario()]);
            return true;
        } catch (error) {
            logger.error(`Error cargando datos (intento ${attempt}/${MAX_RETRIES}): ${error.message}`);
            if (attempt < MAX_RETRIES) {
                await new Promise(resolve => setTimeout(resolve, Math.min(1000 * 2 ** attempt, 5000)));
            }
        }
    }

    notify('⚠️ No se pudo cargar inventario y proveedores. Revisa tu conexión y recarga la página.', 'error');
    return false;
}

// ============================================
// FUNCIONES GLOBALES (llamadas desde el HTML)
// ============================================
Object.assign(window, {
    // Recepción y carrito
    confirmarRecepcion, vaciarCarrito, renderProductSearch,
    // Productos
    openProductModal, closeProductModal, calcularPrecios, crearProducto, addCodeRow,
    // Proveedores
    openSupplierModal, closeSupplierModal, renderSuppliers, guardarProveedor, cancelSupplierEdit,
    // Devoluciones al proveedor
    openReturnModal, closeReturnModal, setReturnReason, renderReturnSearch,
    // Historial y navegación
    cargarHistorial, refreshHistorial, switchView
});

// ============================================
// LECTOR FÍSICO DE CÓDIGOS DE BARRAS
// ============================================
// El lector USB/Bluetooth funciona como un teclado: escribe el código y
// manda Enter. Si el campo de búsqueda tiene el foco, al recibir Enter
// buscamos el producto por código de barras exacto y lo agregamos al carrito.

function setupBarcodeReader() {
    const findInput = $('find');
    if (!findInput) return;

    findInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();

        const code = findInput.value.trim();
        if (!code) return;

        cancelProductSearch();   // descarta la búsqueda pendiente del último carácter

        // Código de unidad, de caja/display/paquete o interno
        const hit = findByCode(code);

        if (hit) {
            agregarAlCarrito(hit.product.id, hit.units);
            if (hit.units > 1) {
                notify(`📦 ${CODE_KINDS[hit.kind] || hit.kind} ×${hit.units}: ${hit.units} unidades de ${hit.product.name}`);
            }
            findInput.value = '';
            return;
        }

        // Solo ofrecer crear producto si parece un código (sin espacios, numérico/alfanumérico)
        if (/^[A-Za-z0-9-]{4,}$/.test(code) &&
            confirm(`Código ${code} no registrado.\n¿Deseas crear un nuevo producto?`)) {
            findInput.value = '';
            openProductModal();
            const barcodeInput = $('newProductBarcode');
            if (barcodeInput) barcodeInput.value = code;
        }
    });
}

// ============================================
// ATAJOS DE TECLADO
// ============================================
// Escape cierra el modal que esté abierto.

function setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if ($('productModal')?.classList.contains('active')) closeProductModal();
        else if ($('returnModal')?.classList.contains('active')) closeReturnModal();
        else if ($('supplierModal')?.classList.contains('active')) closeSupplierModal();
    });
}

// ============================================
// LIMPIEZA DE LA ANTIGUA VERSIÓN OFFLINE
// ============================================
// Borra los datos que dejó el modo offline en este navegador. Es seguro eliminar
// esta función cuando ya no queden equipos con la versión anterior.

function cleanLegacyOfflineStorage() {
    try {
        const QUEUES = ['searys_pending_receptions', 'searys_pending_products', 'searys_pending_suppliers'];

        // Una cola con trabajo sin subir NO se borra: se avisa para no perder datos.
        const unsent = QUEUES.filter(key => {
            try { return JSON.parse(localStorage.getItem(key) || '[]').some(r => !r.synced); }
            catch { return false; }
        });
        if (unsent.length > 0) {
            logger.warn('Hay datos offline sin sincronizar en este navegador: ' + unsent.join(', '));
        }

        ['searys_inventory', 'searys_suppliers', 'searys_id_map', 'searys_last_sync',
         'searys_last_inventory_update', 'searys_last_suppliers_update',
         ...QUEUES.filter(key => !unsent.includes(key))
        ].forEach(key => localStorage.removeItem(key));
    } catch { /* sin acceso a storage */ }
}

// ============================================
// ARRANQUE
// ============================================

async function startApp() {
    logger.success('Iniciando SeArys Recepción...');

    cleanLegacyOfflineStorage();

    // Recepción en curso (carrito, proveedor, factura) — sobrevive a recargas
    const restored = restoreSession();
    renderCart();
    renderSupplierCard();
    cargarSaldoProveedor();
    if (restored) notify('♻️ Recepción en curso restaurada');

    $('invoiceNumber')?.addEventListener('input', saveSession);

    const filterDate = $('filterDate');
    if (filterDate) filterDate.value = todayLocalISO();     // fecha LOCAL, no UTC

    setupConnectionListener();
    await loadDataFromServer();
    if ($('find')?.value.trim()) renderProductSearch();
}

// Los módulos se ejecutan después de que el HTML está listo.
setupBarcodeReader();
setupKeyboardShortcuts();
startApp();
