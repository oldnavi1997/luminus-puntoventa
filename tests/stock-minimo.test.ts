import { describe, it, expect } from "vitest";
import { esStockBajo, parsearStockMinimo, stockTotal, umbralDe } from "@/lib/stock-minimo";

describe("esStockBajo", () => {
  it("usa el general cuando el producto no tiene mínimo propio", () => {
    expect(esStockBajo({ stockTienda: 5, stockAlmacen: 0, stockMinimo: null }, 5)).toBe(true);
    expect(esStockBajo({ stockTienda: 6, stockAlmacen: 0, stockMinimo: null }, 5)).toBe(false);
  });

  it("el mínimo del producto reemplaza al general, hacia arriba y hacia abajo", () => {
    expect(esStockBajo({ stockTienda: 8, stockAlmacen: 0, stockMinimo: 10 }, 5)).toBe(true);
    expect(esStockBajo({ stockTienda: 3, stockAlmacen: 0, stockMinimo: 2 }, 5)).toBe(false);
  });

  it("lo agotado no es stock bajo", () => {
    expect(esStockBajo({ stockTienda: 0, stockAlmacen: 0, stockMinimo: null }, 5)).toBe(false);
  });

  it("un mínimo propio de 0 apaga el aviso para ese producto", () => {
    expect(umbralDe({ stockMinimo: 0 }, 5)).toBe(0);
    expect(esStockBajo({ stockTienda: 1, stockAlmacen: 0, stockMinimo: 0 }, 5)).toBe(false);
  });
});

describe("stockTotal", () => {
  it("suma tienda y almacén", () => {
    expect(stockTotal({ stockTienda: 1, stockAlmacen: 2 })).toBe(3);
  });

  it("no se fía de la columna `stock`: un producto con stock = 0 y unidades no está agotado", () => {
    // Caso real (SKU 793): el admin del ecommerce no mantiene `stock`.
    const desfasado = { stock: 0, stockTienda: 1, stockAlmacen: 2, stockMinimo: null };
    expect(stockTotal(desfasado)).toBe(3);
    expect(esStockBajo(desfasado, 5)).toBe(true);
  });

  it("un negativo (venta de accesorio sin stock) no resta del otro lado", () => {
    expect(stockTotal({ stockTienda: -1, stockAlmacen: 2 })).toBe(2);
  });
});

describe("parsearStockMinimo", () => {
  it("acepta enteros desde 0, como número o texto", () => {
    expect(parsearStockMinimo(3)).toBe(3);
    expect(parsearStockMinimo(" 12 ")).toBe(12);
    expect(parsearStockMinimo("0")).toBe(0);
  });

  it("vacío o null vuelve al general", () => {
    expect(parsearStockMinimo("")).toBeNull();
    expect(parsearStockMinimo(null)).toBeNull();
  });

  it("rechaza lo que no es un entero válido", () => {
    expect(parsearStockMinimo("-1")).toBeUndefined();
    expect(parsearStockMinimo("2.5")).toBeUndefined();
    expect(parsearStockMinimo("abc")).toBeUndefined();
    expect(parsearStockMinimo(100000)).toBeUndefined();
  });
});
