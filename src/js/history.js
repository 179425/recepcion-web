// ============================================
// HISTORY.JS - MÓDULO ES6
// ============================================
import { $, logger, setCargarHistorial, escapeHtml, money } from './utils.js';
import { sb, HISTORY_PAGE_SIZE } from './config.js';

// Registrar cargarHistorial en utils.js para que switchView pueda llamarla
// sin crear un ciclo de imports (utils.js no importa history.js).
// Se ejecuta al cargar este módulo.
setCargarHistorial(cargarHistorial);

// ============================================
// ESTADO Y DOM
// ============================================

const HistoryModule = {
    dom: {
        container:  null,
        filterDate: null,
        init() {
            this.container  = $('historyList');
            this.filterDate = $('filterDate');
        }
    },

    formatters: {
        date: new Intl.DateTimeFormat('es-CO', {
            day: '2-digit', month: 'short', year: 'numeric',
            hour: '2-digit', minute: '2-digit'
        }),
        number: new Intl.NumberFormat('es-CO', {
            minimumFractionDigits: 0, maximumFractionDigits: 0
        })
    },

    state: {
        currentPage:   1,
        isLoading:     false,
        hasDiscountCols: true,
        expandedCards: new Set()
    }
};

// ============================================
// PLANTILLAS HTML
// ============================================

const HistoryTemplates = {
    compactCard(r) {
        const fecha = HistoryModule.formatters.date.format(new Date(r.created_at));
        const total = r.total_amount
            ? HistoryModule.formatters.number.format(r.total_amount)
            : '—';

        return `
            <div class="hc" data-id="${escapeHtml(r.id)}">
                <div class="hc-main">
                    <div class="hc-left">
                        <div class="hc-invoice">#${escapeHtml(r.invoice_number)}</div>
                        <div class="hc-date">${fecha} · ${escapeHtml(r.total_items ?? '—')} un.</div>
                    </div>
                    <div class="hc-right">
                        <div class="hc-supplier">${escapeHtml(r.suppliers?.name || 'N/A')}</div>
                        <div class="hc-total">$${total}</div>
                        ${Number(r.missing_amount) + Number(r.returns_amount) > 0
                            ? `<div class="hc-disc">Factura ${money(r.gross_amount)} · −${money(Number(r.missing_amount) + Number(r.returns_amount))}</div>` : ''}
                    </div>
                    <div class="hc-arrow"><svg class="i"><use href="#i-chevron"/></svg></div>
                </div>
                <div class="hc-products" id="products-${escapeHtml(r.id)}"></div>
            </div>
        `;
    },

    productsList(items, returns = []) {
        if ((!items || items.length === 0) && returns.length === 0) {
            return '<div class="hp-empty">Sin productos</div>';
        }

        const MISS = { faltante: 'Faltante', danado: 'Dañado' };
        const rows = (items || []).map((item, i) => {
            const miss = Number(item.missing_qty) || 0;
            return `
            <div class="hp-item">
                <span class="hp-num">${i + 1}</span>
                <span class="hp-name">${escapeHtml(item.name)}${miss > 0
                    ? ` <span class="hp-tag warn">${escapeHtml(MISS[item.missing_reason] || 'Faltante')} ${miss}</span>` : ''}</span>
                <span class="hp-qty">${miss > 0 ? `${escapeHtml(item.received_qty ?? item.qty - miss)} de ${escapeHtml(item.qty)}` : escapeHtml(item.qty)}</span>
            </div>`;
        }).join('');

        const ret = returns.length === 0 ? '' : `
            <div class="hp-sub">Devoluciones al proveedor</div>
            ${returns.map(r => `
            <div class="hp-item">
                <span class="hp-num ret">↩</span>
                <span class="hp-name">${escapeHtml(r.name)} <span class="hp-tag">${r.reason === 'averiado' ? 'Averiado' : 'Vencido'}</span></span>
                <span class="hp-qty neg">${escapeHtml(r.qty)} · −${money(r.amount)}</span>
            </div>`).join('')}`;

        return rows + ret;
    },

    loading: () => '<div class="h-loading">Cargando...</div>',
    empty:   () => '<div class="h-empty"><div class="empty-icon"><svg class="i"><use href="#i-inbox"/></svg></div><strong>Sin recepciones</strong><span>No hay registros para esta fecha</span></div>',
    error:   () => '<div class="h-error"><div class="empty-icon"><svg class="i"><use href="#i-x"/></svg></div><strong>Error al cargar</strong><span>Revisa tu conexión e inténtalo de nuevo</span></div>',

    loadMoreButton() {
        const btn = document.createElement('button');
        btn.className   = 'h-load-more';
        btn.textContent = 'Cargar más';
        btn.onclick     = handleLoadMore;
        return btn;
    }
};

// ============================================
// CARGAR HISTORIAL
// ============================================

let requestSeq = 0;   // la última petición manda: cambiar el filtro mientras carga ya no se ignora

export async function cargarHistorial(reset = false) {
    if (!HistoryModule.dom.container) HistoryModule.dom.init();

    const container = HistoryModule.dom.container;
    const date      = HistoryModule.dom.filterDate?.value;

    // "Cargar más" no se solapa; un reset (cambio de fecha) siempre se atiende.
    if (!reset && HistoryModule.state.isLoading) return;

    const seq = ++requestSeq;
    HistoryModule.state.isLoading = true;

    if (reset) {
        HistoryModule.state.currentPage = 1;
        HistoryModule.state.expandedCards.clear();
        container.innerHTML = HistoryTemplates.loading();
    }

    try {
        const offset = (HistoryModule.state.currentPage - 1) * HISTORY_PAGE_SIZE;

        const BASE_COLS = 'id, invoice_number, created_at, total_amount, total_items, suppliers(name)';
        const EXT_COLS  = BASE_COLS + ', gross_amount, missing_amount, returns_amount';

        const buildQuery = (cols) => {
            let q = sb
                .from('receptions')
                .select(cols)
                .order('created_at', { ascending: false })
                .range(offset, offset + HISTORY_PAGE_SIZE - 1);

            if (date) {
                // El día se interpreta en hora LOCAL y se convierte a UTC. Antes se enviaba
                // "YYYY-MM-DDT00:00:00" sin zona, que Supabase toma como UTC (en Colombia las
                // recepciones de después de las 7 pm caían en el día siguiente).
                const start = new Date(`${date}T00:00:00`);
                const end   = new Date(start);
                end.setDate(end.getDate() + 1);
                q = q.gte('created_at', start.toISOString()).lt('created_at', end.toISOString());
            }
            return q;
        };

        // Si aún no se corrió el SQL de faltantes/devoluciones, esas columnas no existen: se consulta sin ellas
        let { data, error } = await buildQuery(HistoryModule.state.hasDiscountCols ? EXT_COLS : BASE_COLS);
        if (error && HistoryModule.state.hasDiscountCols) {
            HistoryModule.state.hasDiscountCols = false;
            ({ data, error } = await buildQuery(BASE_COLS));
        }
        if (seq !== requestSeq) return;          // llegó una petición más nueva: descartar esta
        if (error) throw error;

        if (reset) container.innerHTML = '';
        container.querySelector('.h-load-more')?.remove();

        if (!data || data.length === 0) {
            if (HistoryModule.state.currentPage === 1) container.innerHTML = HistoryTemplates.empty();
            return;
        }

        const fragment = document.createDocumentFragment();
        const temp     = document.createElement('div');
        data.forEach(r => {
            temp.innerHTML = HistoryTemplates.compactCard(r);
            fragment.appendChild(temp.firstElementChild);
        });
        container.appendChild(fragment);

        if (data.length === HISTORY_PAGE_SIZE) container.appendChild(HistoryTemplates.loadMoreButton());

    } catch (error) {
        if (seq !== requestSeq) return;
        logger.error('Error cargando historial: ' + error.message);
        if (HistoryModule.state.currentPage === 1) {
            container.innerHTML = HistoryTemplates.error();
        } else {
            HistoryModule.state.currentPage--;     // permitir reintentar "Cargar más"
        }
    } finally {
        if (seq === requestSeq) HistoryModule.state.isLoading = false;
    }
}

// ============================================
// EXPANDIR / COLAPSAR PRODUCTOS
// ============================================

export async function toggleProducts(receptionId) {
    const card        = document.querySelector(`[data-id="${receptionId}"]`);
    const productsDiv = $(`products-${receptionId}`);
    if (!card || !productsDiv) return;

    const isExpanded = HistoryModule.state.expandedCards.has(receptionId);

    if (isExpanded) {
        card.classList.remove('expanded');
        productsDiv.innerHTML = '';
        HistoryModule.state.expandedCards.delete(receptionId);
    } else {
        card.classList.add('expanded');
        productsDiv.innerHTML = '<div class="hp-loading">Cargando productos...</div>';

        try {
            let { data, error } = await sb
                .from('receptions')
                .select('items, returns')
                .eq('id', receptionId)
                .single();
            if (error) {   // sin la columna `returns` (falta el SQL): solo los productos
                ({ data, error } = await sb.from('receptions').select('items').eq('id', receptionId).single());
            }
            if (error) throw error;

            // items puede llegar como texto JSON (recepciones antiguas/offline) o ya
            // como arreglo (columna jsonb guardada por complete_reception).
            let items = data.items ?? [];
            if (typeof items === 'string') items = JSON.parse(items || '[]');
            if (!Array.isArray(items)) items = [];
            let rets = data.returns ?? [];
            if (typeof rets === 'string') rets = JSON.parse(rets || '[]');
            if (!Array.isArray(rets)) rets = [];
            productsDiv.innerHTML = HistoryTemplates.productsList(items, rets);
            HistoryModule.state.expandedCards.add(receptionId);

        } catch (error) {
            logger.error('Error cargando productos: ' + error.message);
            productsDiv.innerHTML = '<div class="hp-error">Error al cargar</div>';
        }
    }
}

// ============================================
// CARGAR MÁS / REFRESCAR
// ============================================

async function handleLoadMore() {
    HistoryModule.state.currentPage++;
    await cargarHistorial(false);
}

export function refreshHistorial() {
    cargarHistorial(true);
}

// ============================================
// INICIALIZACIÓN DEL DOM
// ============================================

function initHistoryDom() {
    HistoryModule.dom.init();
    // Un solo listener para todas las tarjetas (en vez de onclick inline por tarjeta).
    HistoryModule.dom.container?.addEventListener('click', (e) => {
        const main = e.target.closest('.hc-main');
        if (!main) return;
        const card = main.closest('.hc');
        if (card) toggleProducts(card.dataset.id);
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initHistoryDom);
} else {
    initHistoryDom();
}

logger.success('history.js cargado');
