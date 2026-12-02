import { describe, it, expect } from 'vitest';
import { calcPrices, calcItemAmounts, impliedUtilidad, calcReturnAmount, calcTotals, unitCostWithTax, calcPackPrice, roundPrice } from '../src/js/pricing.js';

describe('calcPrices', () => {
    it('costo unitario, impuestos y precio redondeado a 100', () => {
        const r = calcPrices({ totalFacturado: 12000, cantidad: 6, ivaRate: 19, extraTaxRate: 0, utilidadRate: 30 });
        expect(r.costoUnitario).toBe(2000);
        expect(r.totalImpuestosUnidad).toBeCloseTo(380);
        expect(r.costoConImpuestos).toBeCloseTo(2380);
        expect(r.precioVentaFinal).toBe(3100);       // 2380 * 1.30 = 3094 -> 3100
    });
    it('cantidad 0 no divide por cero', () => {
        expect(calcPrices({ totalFacturado: 1000, cantidad: 0 }).costoUnitario).toBe(0);
    });
});

describe('calcItemAmounts', () => {
    it('el total incluye IVA e impuesto extra (el mismo que se registra)', () => {
        const a = calcItemAmounts({ qty: 10, purchasePrice: 1000, ivaRate: 19, extraTaxRate: 5, utilidadRate: 20 });
        expect(a.subtotal).toBe(10000);
        expect(a.iva).toBe(1900);
        expect(a.extraTax).toBe(500);
        expect(a.total).toBe(12400);
        expect(a.profit).toBeCloseTo(2480);
        expect(a.hasTax).toBe(true);
    });
    it('línea sin impuestos', () => {
        const a = calcItemAmounts({ qty: 3, purchasePrice: 500 });
        expect(a.total).toBe(1500);
        expect(a.hasTax).toBe(false);
    });
});

describe('impliedUtilidad', () => {
    it('deduce el % de utilidad desde costo y precio de venta', () => {
        expect(impliedUtilidad(1000, 1300)).toBe(30);
        expect(impliedUtilidad(0, 1300)).toBe(0);
    });
});

describe('faltantes / dañados', () => {
    it('la factura queda igual y el descuento incluye impuestos', () => {
        const a = calcItemAmounts({ qty: 10, purchasePrice: 1000, ivaRate: 19, missingQty: 2 });
        expect(a.total).toBe(11900);            // lo facturado, tal cual
        expect(a.missing).toBe(2);
        expect(a.received).toBe(8);             // lo que entra al inventario
        expect(a.missingAmount).toBe(2380);     // 2 × 1.190
        expect(a.net).toBe(9520);
    });
    it('no se puede descontar más de lo facturado', () => {
        const a = calcItemAmounts({ qty: 3, purchasePrice: 500, missingQty: 9 });
        expect(a.missing).toBe(3);
        expect(a.received).toBe(0);
        expect(a.net).toBe(0);
    });
    it('sin faltantes no cambia nada', () => {
        const a = calcItemAmounts({ qty: 3, purchasePrice: 500 });
        expect(a.missing).toBe(0);
        expect(a.received).toBe(3);
        expect(a.net).toBe(a.total);
    });
});

describe('devoluciones y totales', () => {
    it('valor de la devolución', () => {
        expect(calcReturnAmount({ qty: 4, unitValue: 1250 })).toBe(5000);
        expect(calcReturnAmount({ qty: -1, unitValue: 100 })).toBe(0);
        expect(calcReturnAmount({})).toBe(0);
    });
    it('costo unitario con impuestos', () => {
        expect(unitCostWithTax(1000, 19, 5)).toBe(1240);
    });
    it('total a pagar = factura − faltantes − devoluciones', () => {
        const cart = [
            { qty: 10, purchasePrice: 1000, ivaRate: 19, missingQty: 2 },   // 11.900 − 2.380
            { qty: 5,  purchasePrice: 2000 }                                // 10.000
        ];
        const returns = [{ qty: 3, unitValue: 1500 }];                      // 4.500
        const t = calcTotals(cart, returns);
        expect(t.units).toBe(15);
        expect(t.received).toBe(13);
        expect(t.gross).toBe(21900);
        expect(t.missingAmount).toBe(2380);
        expect(t.returnsAmount).toBe(4500);
        expect(t.discount).toBe(6880);
        expect(t.payable).toBe(15020);
    });
    it('carrito vacío', () => {
        const t = calcTotals([], []);
        expect(t.payable).toBe(0);
        expect(t.discount).toBe(0);
    });
});

describe('ICO (valor en pesos, no porcentaje)', () => {
    it('se reparte entre las unidades y suma al costo', () => {
        // 10 unidades, $10.000 facturados, IVA 19%, ICO $2.000 en total
        const r = calcPrices({ totalFacturado: 10000, cantidad: 10, ivaRate: 19, icoTotal: 2000, utilidadRate: 20 });
        expect(r.costoUnitario).toBe(1000);
        expect(r.icoUnidad).toBe(200);
        expect(r.totalImpuestosUnidad).toBe(390);          // 190 de IVA + 200 de ICO
        expect(r.costoConImpuestos).toBe(1390);
        expect(r.precioExacto).toBeCloseTo(1668);
        expect(r.precioVentaFinal).toBe(1700);
    });
    it('sin ICO el resultado es el de siempre', () => {
        const a = calcPrices({ totalFacturado: 10000, cantidad: 10, ivaRate: 19, utilidadRate: 20 });
        const b = calcPrices({ totalFacturado: 10000, cantidad: 10, ivaRate: 19, icoTotal: 0, utilidadRate: 20 });
        expect(b).toEqual(a);
    });
    it('entra al total de la línea y a lo que se descuenta por faltantes', () => {
        const a = calcItemAmounts({ qty: 10, purchasePrice: 1000, ivaRate: 19, icoUnit: 200, missingQty: 2 });
        expect(a.ico).toBe(2000);
        expect(a.total).toBe(13900);                       // 10.000 + 1.900 + 2.000
        expect(a.missingAmount).toBe(2780);                // 2 × 1.390
        expect(a.hasTax).toBe(true);
    });
    it('utilidad implícita al editar con ICO', () => {
        expect(impliedUtilidad(1000, 1700, 19, 0, 200)).toBeCloseTo(22.3, 1);
    });
});

describe('precio de presentaciones (caja, display…)', () => {
    it('usa el costo de las N unidades con impuestos y la misma utilidad', () => {
        const r = calcPrices({ totalFacturado: 10000, cantidad: 10, ivaRate: 19, utilidadRate: 20 });
        // 12 × 1.190 × 1,2 = 17.136 → 17.100
        expect(calcPackPrice(12, { costoConImpuestos: r.costoConImpuestos, utilidadRate: 20 })).toBe(17100);
    });
    it('sin datos devuelve 0', () => {
        expect(calcPackPrice(0, { costoConImpuestos: 1000, utilidadRate: 20 })).toBe(0);
        expect(calcPackPrice(12, { costoConImpuestos: 0, utilidadRate: 20 })).toBe(0);
    });
    it('redondeo a la centena', () => {
        expect(roundPrice(1649)).toBe(1600);
        expect(roundPrice(1650)).toBe(1700);
    });
});

describe('destino de las devoluciones', () => {
    const cart = [{ qty: 10, purchasePrice: 1000 }];             // factura 10.000
    const rets = [{ qty: 2, unitValue: 1500 }];                  // devolución 3.000

    it('"esta factura": se descuenta de lo que se paga', () => {
        const t = calcTotals(cart, rets, { returnsHere: true });
        expect(t.returnsAmount).toBe(3000);
        expect(t.returnsElsewhere).toBe(0);
        expect(t.payable).toBe(7000);
    });
    it('saldo a favor u otra factura: no cambia lo que se paga ahora', () => {
        const t = calcTotals(cart, rets, { returnsHere: false });
        expect(t.returnsAmount).toBe(0);
        expect(t.returnsElsewhere).toBe(3000);
        expect(t.returnsTotal).toBe(3000);
        expect(t.payable).toBe(10000);
    });
    it('saldo a favor aplicado a esta factura', () => {
        const t = calcTotals(cart, [], { creditApplied: 2500 });
        expect(t.creditApplied).toBe(2500);
        expect(t.payable).toBe(7500);
    });
    it('todo junto', () => {
        const t = calcTotals(cart, rets, { returnsHere: true, creditApplied: 1000 });
        expect(t.discount).toBe(4000);
        expect(t.payable).toBe(6000);
    });
});
