// ============================================
// PRICING.JS - Cálculos puros (sin DOM, sin estado)
// ============================================
// Única fuente de verdad para costo, impuestos, utilidad y totales.
// Se usa en la calculadora, en el carrito y al confirmar la recepción.

const num = (v) => Number(v) || 0;

/** Calculadora de precios del modal de producto. */
export function calcPrices({ totalFacturado = 0, cantidad = 0, ivaRate = 0, extraTaxRate = 0, utilidadRate = 0 } = {}) {
    const costoUnitario        = num(cantidad) > 0 ? num(totalFacturado) / num(cantidad) : 0;
    const ivaUnidad            = costoUnitario * (num(ivaRate) / 100);
    const extraTaxUnidad       = costoUnitario * (num(extraTaxRate) / 100);
    const totalImpuestosUnidad = ivaUnidad + extraTaxUnidad;
    const costoConImpuestos    = costoUnitario + totalImpuestosUnidad;
    const utilidadUnidad       = costoConImpuestos * (num(utilidadRate) / 100);
    const precioVentaFinal     = Math.round((costoConImpuestos + utilidadUnidad) / 100) * 100;

    return { costoUnitario, ivaUnidad, extraTaxUnidad, totalImpuestosUnidad,
             costoConImpuestos, utilidadUnidad, precioVentaFinal };
}

/** % de utilidad implícito en un producto ya existente (para precargar la edición). */
export function impliedUtilidad(purchasePrice, salePrice, ivaRate = 0, extraTaxRate = 0) {
    const base = num(purchasePrice) * (1 + (num(ivaRate) + num(extraTaxRate)) / 100);
    if (base <= 0 || num(salePrice) <= 0) return 0;
    return Math.round((num(salePrice) / base - 1) * 1000) / 10;
}

/** Importes de una línea del carrito. Usado por pantalla Y por la recepción guardada,
 *  así el total que ve el usuario es el que se registra. */
export function calcItemAmounts(item) {
    const qty          = num(item.qty);
    const purchase     = num(item.purchasePrice);
    const ivaRate      = num(item.ivaRate);
    const extraTaxRate = num(item.extraTaxRate);
    const utilidadRate = num(item.utilidadRate);

    const subtotal = purchase * qty;
    const iva      = subtotal * (ivaRate / 100);
    const extraTax = subtotal * (extraTaxRate / 100);
    const total    = subtotal + iva + extraTax;
    const profit   = total * (utilidadRate / 100);

    return { qty, purchase, ivaRate, extraTaxRate, utilidadRate, subtotal, iva, extraTax, total, profit,
             hasTax: ivaRate > 0 || extraTaxRate > 0 };
}
