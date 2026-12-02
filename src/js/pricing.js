// ============================================
// PRICING.JS - Cálculos puros (sin DOM, sin estado)
// ============================================
// Única fuente de verdad para costo, impuestos, utilidad y totales.
// Se usa en la calculadora, en el carrito y al confirmar la recepción.

const num = (v) => Number(v) || 0;

/** Calculadora de precios del modal de producto.
 *
 *  `icoTotal` es el ICO (impuesto al consumo) como VALOR en pesos de toda la factura de ese
 *  producto, tal como aparece en la factura (no es un porcentaje); se reparte entre las unidades. */
export function calcPrices({ totalFacturado = 0, cantidad = 0, ivaRate = 0, extraTaxRate = 0, icoTotal = 0, utilidadRate = 0 } = {}) {
    const costoUnitario        = num(cantidad) > 0 ? num(totalFacturado) / num(cantidad) : 0;
    const ivaUnidad            = costoUnitario * (num(ivaRate) / 100);
    const extraTaxUnidad       = costoUnitario * (num(extraTaxRate) / 100);
    const icoUnidad            = num(cantidad) > 0 ? num(icoTotal) / num(cantidad) : 0;
    const totalImpuestosUnidad = ivaUnidad + extraTaxUnidad + icoUnidad;
    const costoConImpuestos    = costoUnitario + totalImpuestosUnidad;
    const utilidadUnidad       = costoConImpuestos * (num(utilidadRate) / 100);
    const precioExacto         = costoConImpuestos + utilidadUnidad;          // sin redondear
    const precioVentaFinal     = roundPrice(precioExacto);

    return { costoUnitario, ivaUnidad, extraTaxUnidad, icoUnidad, totalImpuestosUnidad,
             costoConImpuestos, utilidadUnidad, precioExacto, precioVentaFinal };
}

/** Los precios de venta se redondean a la centena más cercana. */
export const roundPrice = (n) => Math.round(num(n) / 100) * 100;

/** Precio de una presentación (caja, display…) con las mismas reglas que la unidad:
 *  costo de las N unidades con impuestos + la misma utilidad, redondeado a la centena. */
export function calcPackPrice(units, { costoConImpuestos = 0, utilidadRate = 0 } = {}) {
    const n = Math.floor(num(units));
    if (n < 1 || num(costoConImpuestos) <= 0) return 0;
    return roundPrice(n * num(costoConImpuestos) * (1 + num(utilidadRate) / 100));
}

/** % de utilidad implícito en un producto ya existente (para precargar la edición). */
export function impliedUtilidad(purchasePrice, salePrice, ivaRate = 0, extraTaxRate = 0, icoUnit = 0) {
    const base = unitCostWithTax(purchasePrice, ivaRate, extraTaxRate, icoUnit);
    if (base <= 0 || num(salePrice) <= 0) return 0;
    return Math.round((num(salePrice) / base - 1) * 1000) / 10;
}

/** Costo de UNA unidad con sus impuestos (lo que realmente se paga por ella en la factura).
 *  IVA e impuesto extra son porcentajes; el ICO es un valor fijo en pesos por unidad. */
export function unitCostWithTax(purchase, ivaRate = 0, extraTaxRate = 0, icoUnit = 0) {
    return num(purchase) * (1 + (num(ivaRate) + num(extraTaxRate)) / 100) + num(icoUnit);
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
    const icoUnit      = num(item.icoUnit);
    const utilidadRate = num(item.utilidadRate);

    const subtotal = purchase * qty;
    const iva      = subtotal * (ivaRate / 100);
    const extraTax = subtotal * (extraTaxRate / 100);
    const ico      = icoUnit * qty;
    const total    = subtotal + iva + extraTax + ico;
    const profit   = total * (utilidadRate / 100);

    const missing       = Math.min(Math.max(num(item.missingQty), 0), Math.max(qty, 0));
    const received      = qty - missing;
    const missingAmount = Math.round(missing * unitCostWithTax(purchase, ivaRate, extraTaxRate, icoUnit));

    return { qty, purchase, ivaRate, extraTaxRate, icoUnit, utilidadRate, subtotal, iva, extraTax, ico, total, profit,
             missing, received, missingAmount, net: total - missingAmount,
             hasTax: ivaRate > 0 || extraTaxRate > 0 || icoUnit > 0 };
}

/** Valor de una devolución al proveedor (productos vencidos o averiados que se descuentan de la factura). */
export function calcReturnAmount(ret) {
    return Math.round(Math.max(num(ret?.qty), 0) * Math.max(num(ret?.unitValue), 0));
}

/** Totales de toda la recepción: lo facturado, los descuentos y lo que realmente se paga.
 *
 *  Las devoluciones solo restan de ESTA factura cuando `returnsHere` es true (destino "esta factura").
 *  Si van a un saldo a favor o a otra factura, se informan en `returnsElsewhere` pero no cambian
 *  lo que se paga ahora. `creditApplied` es el saldo a favor que se usa para pagar esta factura. */
export function calcTotals(cartItems = [], returnItems = [], { returnsHere = true, creditApplied = 0 } = {}) {
    let units = 0, received = 0, missingUnits = 0, gross = 0, missingAmount = 0;
    for (const item of cartItems) {
        const a = calcItemAmounts(item);
        units         += a.qty;
        received      += a.received;
        missingUnits  += a.missing;
        gross         += a.total;
        missingAmount += a.missingAmount;
    }

    let returnsUnits = 0, returnsTotal = 0;
    for (const r of returnItems) {
        returnsUnits += Math.max(num(r.qty), 0);
        returnsTotal += calcReturnAmount(r);
    }
    const returnsAmount    = returnsHere ? returnsTotal : 0;
    const returnsElsewhere = returnsHere ? 0 : returnsTotal;
    const credit           = Math.max(Math.round(num(creditApplied)), 0);

    gross = Math.round(gross);
    const discount = missingAmount + returnsAmount + credit;
    return { units, received, missingUnits, gross, missingAmount, returnsUnits,
             returnsTotal, returnsAmount, returnsElsewhere, creditApplied: credit,
             discount, payable: gross - discount };
}
