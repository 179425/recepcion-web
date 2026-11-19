// ============================================
// MAIN.JS - ORQUESTADOR PRINCIPAL (ES6)
// ============================================
// Este es el único punto de entrada. Importa todos los módulos,
// inyecta las dependencias circulares resueltas y arranca la app.
// ============================================
import { $, logger, notify, updateSyncBadge, setOfflineManager, switchView, todayLocalISO } from './js/utils.js';
import { inventory, suppliers, cart } from './js/config.js';
import { OfflineManager } from './js/offline-manager.js';
import { renderCart, updateCartAfterSync, vaciarCarrito, agregarAlCarrito } from './js/cart.js';
import { cargarInventario, renderProductSearch,
         openProductModal, closeProductModal,
         calcularPrecios, crearProducto } from './js/products.js';
import { cargarProveedores, openSupplierModal, closeSupplierModal,
         renderSuppliers, crearProveedor } from './js/suppliers.js';
import { confirmarRecepcion } from './js/reception.js';
import { cargarHistorial, refreshHistorial } from './js/history.js';
import { showAdminPanel } from './js/admin-recepciones.js';
import { restoreSession, saveSession, clearSession } from './js/session.js';

// ── Inyección de dependencias ────────────────────────────────────────────────
// utils.js no puede importar OfflineManager (ciclo), así que se lo pasamos
// aquí, una vez que ambos módulos están cargados.
setOfflineManager(OfflineManager);
// history.js ya llama setCargarHistorial() al cargarse — no hace falta aquí.
// products.js ya llama setCalcularPrecios() al cargarse — no hace falta aquí.

// ============================================
// ESTADO DE CONEXIÓN
// ============================================

function updateConnectionStatus(online) {
    const indicator = $('connectionIndicator');
    if (!indicator) return;
    indicator.textContent = online ? '🟢 Online' : '🔴 Offline';
    indicator.classList.toggle('offline', !online);
}

// ============================================
// CARGAR DATOS CON REINTENTOS
// ============================================

async function loadDataFromServer(dataType = 'both') {
    const MAX_RETRIES = 3;
    let retries = 0;

    while (retries < MAX_RETRIES) {
        try {
            logger.info(`Intento ${retries + 1}/${MAX_RETRIES} de cargar ${dataType}...`);

            if (dataType === 'suppliers' || dataType === 'both') {
                const suppliersData = await cargarProveedores(true);
                if (suppliersData && suppliersData.length > 0) {
                    logger.success(`Proveedores cargados: ${suppliersData.length}`);
                }
            }

            if (dataType === 'inventory' || dataType === 'both') {
                const inventoryData = await cargarInventario(true);
                if (inventoryData && inventoryData.length > 0) {
                    logger.success(`Inventario cargado: ${inventoryData.length}`);
                }
            }

            return true;

        } catch (error) {
            retries++;
            logger.error(`Error en intento ${retries}: ${error.message}`);

            if (retries < MAX_RETRIES) {
                const waitTime = Math.min(1000 * Math.pow(2, retries), 5000);
                logger.info(`Esperando ${waitTime}ms antes de reintentar...`);
                await new Promise(resolve => setTimeout(resolve, waitTime));
            }
        }
    }

    logger.warn(`No se pudo cargar datos del servidor después de ${MAX_RETRIES} intentos`);
    return false;
}

// ============================================
// SINCRONIZACIÓN CON NOTIFICACIONES
// ============================================

async function syncWithProgressNotifications() {
    try {
        notify('📤 Iniciando sincronización...', 'success');

        logger.info('=== SINCRONIZACIÓN MANUAL INICIADA ===');
        logger.info('Estado ANTES: inventory=' + inventory.length);

        const tempProductsInMemory = inventory.filter(p => String(p.id).startsWith('temp_'));
        if (tempProductsInMemory.length > 0) {
            logger.warn(`Productos temporales en memoria: ${tempProductsInMemory.length}`);
        }

        const syncResult = await OfflineManager.syncPendingReceptions();

        logger.info('Estado DESPUÉS: inventory=' + inventory.length);

        const tempProductsAfter = inventory.filter(p => String(p.id).startsWith('temp_'));
        if (tempProductsAfter.length > 0) {
            logger.warn(`AÚN HAY productos temporales: ${tempProductsAfter.length}`);
        } else {
            logger.success('Todos los IDs temporales fueron reemplazados');
        }

        let message = '📊 RESULTADO DE SINCRONIZACIÓN:\n\n';

        if (syncResult.supplierSync) {
            if (syncResult.supplierSync.synced > 0) {
                message += `✅ ${syncResult.supplierSync.synced} proveedores sincronizados\n`;
                notify(`✅ ${syncResult.supplierSync.synced} proveedores sincronizados`, 'success');
            }
            if (syncResult.supplierSync.errors.length > 0) {
                message += `❌ ${syncResult.supplierSync.errors.length} proveedores con errores\n`;
            }
        }

        if (syncResult.productSync) {
            if (syncResult.productSync.synced > 0) {
                message += `✅ ${syncResult.productSync.synced} productos sincronizados\n`;
                notify(`✅ ${syncResult.productSync.synced} productos sincronizados`, 'success');

                if (syncResult.productSync.mapping && Object.keys(syncResult.productSync.mapping).length > 0) {
                    logger.info('Mapeo de IDs:');
                    Object.entries(syncResult.productSync.mapping).forEach(([tempId, realId]) => {
                        logger.info(`  ${tempId} → ${realId}`);
                    });
                }
            }

            const idMap = OfflineManager.getIdMap();   // incluye mapeos de intentos anteriores
            updateCartAfterSync(idMap.products, idMap.suppliers);

            if (syncResult.productSync.errors.length > 0) {
                message += `❌ ${syncResult.productSync.errors.length} productos con errores\n`;
            }
        }

        if (syncResult.synced > 0) {
            message += `✅ ${syncResult.synced} recepciones sincronizadas\n`;
            notify(`✅ ${syncResult.synced} recepciones sincronizadas`, 'success');
        }

        if (syncResult.errors.length > 0) {
            message += `\n❌ ${syncResult.errors.length} recepciones con errores:\n`;
            syncResult.errors.forEach((e, i) => {
                message += `${i + 1}. Factura #${e.reception}: ${e.error}\n`;
            });
            notify(`⚠️ ${syncResult.errors.length} recepciones con errores`, 'error');
        }

        if (syncResult.synced > 0 && syncResult.errors.length === 0) {
            message += '\n🎉 ¡Sincronización completada exitosamente!';

            logger.info('Recargando inventario desde servidor...');
            await loadDataFromServer('inventory');
            notify('✅ Inventario actualizado desde servidor', 'success');

            logger.info('Inventario final: ' + inventory.length + ' productos');
        }

        alert(message);
        updateSyncBadge();

    } catch (error) {
        logger.error('Error en sincronización: ' + error.message);
        notify('❌ Error en sincronización: ' + error.message, 'error');
    }
}

// ============================================
// LISTENER DE CONEXIÓN
// ============================================

function setupConnectionListener() {
    let reconnectTimeout = null;

    window.addEventListener('online', async () => {
        logger.success('Conexión restaurada');
        updateConnectionStatus(true);

        if (reconnectTimeout) clearTimeout(reconnectTimeout);

        reconnectTimeout = setTimeout(async () => {
            notify('🟢 Conexión restaurada', 'success');

            const hasConnection = await OfflineManager.checkConnection(2);
            if (!hasConnection) {
                logger.warn('Conexión inestable, esperando...');
                notify('⚠️ Verificando conexión...', 'error');
                return;
            }

            const stats = OfflineManager.getCacheStats();
            if (stats.pendingReceptions > 0 || stats.pendingProducts > 0 || stats.pendingSuppliers > 0) {
                if (confirm(`📤 Conexión restaurada!\n\nTienes:\n• ${stats.pendingProducts} productos nuevos\n• ${stats.pendingSuppliers} proveedores nuevos\n• ${stats.pendingReceptions} recepciones pendientes\n\n¿Sincronizar ahora?`)) {
                    await syncWithProgressNotifications();
                }
            } else {
                notify('✅ Todo sincronizado');
            }

            // Refrescar DESPUÉS de sincronizar (la fusión protege los pendientes igualmente)
            try {
                await loadDataFromServer('both');
            } catch (error) {
                logger.error('Error actualizando datos: ' + error.message);
            }
        }, 2000);
    });

    window.addEventListener('offline', () => {
        logger.warn('Conexión perdida');
        updateConnectionStatus(false);
        notify('🔴 Sin conexión - Modo offline activado', 'error');

        const stats = OfflineManager.getCacheStats();
        logger.info(`Datos en caché: ${stats.inventoryCount} productos, ${stats.suppliersCount} proveedores`);
    });
}

// ============================================
// FUNCIONES GLOBALES (llamadas desde HTML)
// ============================================
// Exponer en window todo lo que el HTML invoca directamente por nombre
// via onclick / oninput / onchange.

// — Recepción y carrito —
window.confirmarRecepcion   = confirmarRecepcion;
window.vaciarCarrito        = vaciarCarrito;
window.renderProductSearch  = renderProductSearch;

// — Productos —
window.openProductModal     = openProductModal;
window.closeProductModal    = closeProductModal;
window.calcularPrecios      = calcularPrecios;
window.crearProducto        = crearProducto;

// — Proveedores —
window.openSupplierModal    = openSupplierModal;
window.closeSupplierModal   = closeSupplierModal;
window.renderSuppliers      = renderSuppliers;
window.crearProveedor       = crearProveedor;

// — Historial —
window.cargarHistorial      = cargarHistorial;
window.refreshHistorial     = refreshHistorial;

// — Navegación —
window.switchView           = switchView;

// — Admin —
window.showAdminPanel       = showAdminPanel;

// — Sincronización y caché —
window.forceSyncPendingReceptions = async function() {
    const hasConnection = await OfflineManager.checkConnection(2);
    if (!hasConnection) {
        alert('❌ Sin conexión a internet.\n\nNo se puede sincronizar en este momento.');
        return;
    }
    await syncWithProgressNotifications();
};

window.showCacheStats = function() {
    const stats             = OfflineManager.getCacheStats();
    const pendingProducts   = JSON.parse(localStorage.getItem('searys_pending_products')  || '[]');
    const pendingSuppliers  = JSON.parse(localStorage.getItem('searys_pending_suppliers') || '[]');
    const pendingReceptions = OfflineManager.loadPendingReceptions().filter(r => !r.synced);
    const lastSync          = stats.lastSync ? new Date(stats.lastSync).toLocaleString('es-CO') : 'Nunca';

    let message = `📊 ESTADÍSTICAS DE CACHÉ\n\n`;
    message += `📦 Productos: ${stats.inventoryCount}\n`;
    message += `🏢 Proveedores: ${stats.suppliersCount}\n\n`;
    message += `⏳ PENDIENTES DE SINCRONIZAR:\n`;
    message += `• ${stats.pendingProducts} productos nuevos\n`;
    message += `• ${stats.pendingSuppliers} proveedores nuevos\n`;
    message += `• ${stats.pendingReceptions} recepciones\n\n`;

    if (pendingProducts.length > 0) {
        message += `📦 Productos pendientes:\n`;
        pendingProducts.forEach((p, i) => { message += `${i + 1}. ${p.product.name}\n`; });
        message += `\n`;
    }
    if (pendingSuppliers.length > 0) {
        message += `🏢 Proveedores pendientes:\n`;
        pendingSuppliers.forEach((s, i) => { message += `${i + 1}. ${s.supplier.name}\n`; });
        message += `\n`;
    }
    if (pendingReceptions.length > 0) {
        message += `📤 Recepciones pendientes:\n`;
        pendingReceptions.forEach((r, i) => { message += `${i + 1}. Factura #${r.invoice_number} (${r.total_items} items)\n`; });
        message += `\n`;
    }

    message += `✅ Recepciones sincronizadas: ${stats.syncedReceptions}\n`;
    message += `📅 Última sincronización: ${lastSync}\n`;
    message += `💾 Tamaño de caché: ${stats.cacheSize}\n`;
    message += `${stats.cacheValid ? '✅ Caché válida (<24h)' : '⚠️ Caché antigua (>24h)'}`;

    alert(message);
};

window.clearAllCache = function() {
    if (confirm('⚠️ ¿Estás seguro de limpiar toda la caché?\n\nEsto eliminará todos los datos locales y necesitarás conexión para volver a usarla.')) {
        OfflineManager.clearCache();
        clearSession();
        inventory.length = 0;
        suppliers.length = 0;
        cart.length      = 0;
        renderCart();
        notify('✅ Caché limpiada', 'success');
        updateSyncBadge();
        alert('✅ Caché limpiada.\n\nRecarga la app para descargar datos frescos del servidor.');
    }
};

// ============================================
// ARRANQUE
// ============================================

async function startApp() {
    logger.success('Iniciando SeArys Recepción...');

    // 1) Caché local (inventario / proveedores)
    inventory.length = 0;
    inventory.push(...OfflineManager.loadInventory());
    suppliers.length = 0;
    suppliers.push(...OfflineManager.loadSuppliers());

    // 2) Recepción en curso (carrito, proveedor, factura) — sobrevive a recargas
    const restored = restoreSession();
    const idMap = OfflineManager.getIdMap();
    updateCartAfterSync(idMap.products, idMap.suppliers);   // por si algo se sincronizó entre tanto
    renderCart();
    if (restored) notify('♻️ Recepción en curso restaurada');

    $('invoiceNumber')?.addEventListener('input', saveSession);

    const filterDate = $('filterDate');
    if (filterDate) filterDate.value = todayLocalISO();     // fecha LOCAL, no UTC

    // 3) Conexión
    const hasConnection = await OfflineManager.checkConnection(3);
    updateConnectionStatus(hasConnection);
    setupConnectionListener();

    if (hasConnection) {
        // Orden importante: primero sincronizar lo pendiente, luego refrescar desde el servidor.
        const stats = OfflineManager.getCacheStats();
        if (stats.pendingReceptions > 0 || stats.pendingProducts > 0 || stats.pendingSuppliers > 0) {
            if (confirm(`📤 Tienes:\n• ${stats.pendingProducts} productos nuevos\n• ${stats.pendingSuppliers} proveedores nuevos\n• ${stats.pendingReceptions} recepciones pendientes\n\n¿Sincronizar ahora?`)) {
                await syncWithProgressNotifications();
            } else {
                notify('⏸️ Sincronización pospuesta. Usa el botón 🔄 cuando quieras.');
            }
        }

        const ok = await loadDataFromServer('both');
        if (ok) {
            if ($('find')?.value.trim()) renderProductSearch();
        } else {
            notify('⚠️ No se pudo actualizar desde el servidor; usando datos locales', 'error');
        }
    } else if (inventory.length === 0 && suppliers.length === 0) {
        notify('⚠️ Sin datos en caché. Necesitas conexión inicial para descargar datos.', 'error');
    } else {
        notify(`🔴 Modo offline: ${inventory.length} productos, ${suppliers.length} proveedores`);
    }

    updateSyncBadge();
}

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

        const product = inventory.find(p => p.barcode && String(p.barcode) === code);
        const resultsDiv = $('productSearchResults');

        if (product) {
            agregarAlCarrito(product.id);
            findInput.value = '';
            if (resultsDiv) { resultsDiv.style.display = 'none'; resultsDiv.innerHTML = ''; }
            return;
        }

        // Solo ofrecer crear producto si parece un código (sin espacios, numérico/alfanumérico)
        if (/^[A-Za-z0-9\-]{4,}$/.test(code) &&
            confirm(`Código ${code} no registrado.\n¿Deseas crear un nuevo producto?`)) {
            findInput.value = '';
            if (resultsDiv) { resultsDiv.style.display = 'none'; resultsDiv.innerHTML = ''; }
            openProductModal();
            const barcodeInput = $('newProductBarcode');
            if (barcodeInput) barcodeInput.value = code;
        }
    });
}

// Sin login por ahora: la app arranca directamente.
window.onload = () => {
    setupBarcodeReader();
    startApp();
};
