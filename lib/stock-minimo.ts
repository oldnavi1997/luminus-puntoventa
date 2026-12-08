/**
 * Cuándo un producto tiene «stock bajo».
 *
 * Hay un umbral general (`PosConfig.stockMinimo`, 5 si nadie lo cambió) y cada
 * producto puede reemplazarlo con el suyo (`Product.stockMinimo`; null = rige el
 * general). Bajo es tener entre 1 y el umbral, sobre el stock total: lo que está
 * en 0 es «agotado», que es otra cosa.
 *
 * Sin imports a propósito: lo usa también el inventario en el navegador.
 */

export const STOCK_MINIMO_POR_DEFECTO = 5;

/** Tope razonable para que un error de tipeo no marque todo como bajo. */
export const STOCK_MINIMO_MAXIMO = 9999;

export type ConStockMinimo = { stockTienda: number; stockAlmacen: number; stockMinimo: number | null };

/**
 * Unidades de un producto: tienda + almacén. **No leer `Product.stock`**: es un
 * total legacy que el admin del ecommerce no mantiene (crea y edita productos
 * sin tocarlo), así que en producción hay productos con unidades en tienda o
 * almacén y `stock = 0`. El ecommerce ya calcula así su disponibilidad
 * (`stockDisponible`); el POS sigue escribiendo la columna, pero no la lee.
 */
export function stockTotal(p: { stockTienda: number; stockAlmacen: number }): number {
  return Math.max(0, p.stockTienda) + Math.max(0, p.stockAlmacen);
}

export function umbralDe(p: { stockMinimo: number | null }, general: number): number {
  return p.stockMinimo ?? general;
}

export function esStockBajo(p: ConStockMinimo, general: number): boolean {
  const total = stockTotal(p);
  return total > 0 && total <= umbralDe(p, general);
}

/**
 * Lo que llega del formulario: un entero entre 0 y el máximo. `null` y "" valen
 * null (para el mínimo propio de un producto: volver al general). Devuelve
 * `undefined` si el valor no sirve, para que la ruta responda 400.
 */
export function parsearStockMinimo(v: unknown): number | null | undefined {
  if (v === null || v === "") return null;
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : NaN;
  if (!Number.isInteger(n) || n < 0 || n > STOCK_MINIMO_MAXIMO) return undefined;
  return n;
}
