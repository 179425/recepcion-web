import { describe, it, expect } from 'vitest';
import { calcPrices, calcItemAmounts, impliedUtilidad, calcReturnAmount, calcTotals, unitCostWithTax } from '../src/js/pricing.js';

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
