import { describe, it, expect } from 'vitest';
import { calcPrices, calcItemAmounts, impliedUtilidad } from '../src/js/pricing.js';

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
