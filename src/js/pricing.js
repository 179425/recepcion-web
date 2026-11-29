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

/** Costo de UNA unidad con sus impuestos (lo que realmente se paga por ella en la factura). */
export function unitCostWithTax(purchase, ivaRate = 0, extraTaxRate = 0) {
    return num(purchase) * (1 + (num(ivaRate) + num(extraTaxRate)) / 100);
}

/** Importes de una línea del carrito. Usado por pantalla Y por la recepción guardada,
 *  así el total que ve el usuario es el que se registra.
 *
 *  `qty` / `total` son lo FACTURADO (la factura se ingresa tal cual llegó). Si parte de la
 *  mercancía llegó dañada o no llegó, `missingQty` indica cuántas unidades se descuentan:
 *  `received` es lo que realmente entra al inventario y `missingAmount` lo que se resta del pago. */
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

    const missing       = Math.min(Math.max(num(item.missingQty), 0), Math.max(qty, 0));
    const received      = qty - missing;
    const missingAmount = Math.round(missing * unitCostWithTax(purchase, ivaRate, extraTaxRate));

    return { qty, purchase, ivaRate, extraTaxRate, utilidadRate, subtotal, iva, extraTax, total, profit,
             missing, received, missingAmount, net: total - missingAmount,
             hasTax: ivaRate > 0 || extraTaxRate > 0 };
}

/** Valor de una devolución al proveedor (productos vencidos o averiados que se descuentan de la factura). */
export function calcReturnAmount(ret) {
    return Math.round(Math.max(num(ret?.qty), 0) * Math.max(num(ret?.unitValue), 0));
}

/** Totales de toda la recepción: lo facturado, los descuentos y lo que realmente se paga. */
export function calcTotals(cartItems = [], returnItems = []) {
    let units = 0, received = 0, missingUnits = 0, gross = 0, missingAmount = 0;
    for (const item of cartItems) {
        const a = calcItemAmounts(item);
        units         += a.qty;
        received      += a.received;
        missingUnits  += a.missing;
        gross         += a.total;
        missingAmount += a.missingAmount;
    }

    let returnsUnits = 0, returnsAmount = 0;
    for (const r of returnItems) {
        returnsUnits  += Math.max(num(r.qty), 0);
        returnsAmount += calcReturnAmount(r);
    }

    gross = Math.round(gross);
    const discount = missingAmount + returnsAmount;
    return { units, received, missingUnits, gross, missingAmount, returnsUnits, returnsAmount,
             discount, payable: gross - discount };
}
