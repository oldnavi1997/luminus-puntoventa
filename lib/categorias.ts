import { prisma } from "@/lib/prisma";

/**
 * El árbol de categorías del catálogo, para filtrar productos en el POS.
 *
 * Las categorías vienen del ecommerce y se anidan («Hombres › Material ›
 * Titanio»), y un producto puede estar en varias a la vez. Filtrar solo por
 * asignación directa dejaba vacías las ramas que no tienen productos propios:
 * «Lentes de sol» no tiene ninguno, los suyos están en «Hombres» y «Mujeres»
 * dentro de ella. Por eso elegir una categoría incluye toda su rama.
 */

/** Valor de `category` para los productos sin ninguna categoría. */
export const SIN_CATEGORIA = "sin";

type Fila = { id: string; name: string; parentId: string | null; sortOrder: number };

export async function leerCategorias(): Promise<Fila[]> {
  return prisma.category.findMany({ select: { id: true, name: true, parentId: true, sortOrder: true } });
}

/** La categoría y todas las que cuelgan de ella. */
export function rama(id: string, categorias: Fila[]): string[] {
  const hijas = new Map<string, string[]>();
  for (const c of categorias) {
    if (!c.parentId) continue;
    hijas.set(c.parentId, [...(hijas.get(c.parentId) ?? []), c.id]);
  }
  const out: string[] = [];
  const pila = [id];
  while (pila.length) {
    const actual = pila.pop()!;
    if (out.includes(actual)) continue; // por si alguien armó un ciclo
    out.push(actual);
    pila.push(...(hijas.get(actual) ?? []));
  }
  return out;
}

export type NodoCategoria = {
  id: string;
  name: string;
  /** «Hombres › Material › Titanio»: los nombres se repiten entre ramas. */
  ruta: string;
  nivel: number;
  /** Productos activos en la rama, sin contar dos veces al que está en varias. */
  productos: number;
};

/**
 * El árbol aplanado en orden de lectura, con cuántos productos activos hay en
 * cada rama. Las ramas vacías no salen: no hay nada que filtrar ahí.
 */
export async function arbolConConteos(): Promise<{ nodos: NodoCategoria[]; sinCategoria: number; total: number }> {
  const [categorias, asignaciones, total, sinCategoria] = await Promise.all([
    leerCategorias(),
    prisma.$queryRaw<{ categoria: string; producto: string }[]>`
      SELECT pc."A" AS categoria, pc."B" AS producto
      FROM "_ProductCategories" pc JOIN "Product" p ON p.id = pc."B" WHERE p.active`,
    prisma.product.count({ where: { active: true } }),
    prisma.product.count({ where: { active: true, categories: { none: {} } } }),
  ]);

  const porCategoria = new Map<string, string[]>();
  for (const a of asignaciones) porCategoria.set(a.categoria, [...(porCategoria.get(a.categoria) ?? []), a.producto]);

  const hijas = new Map<string | null, Fila[]>();
  for (const c of categorias) hijas.set(c.parentId, [...(hijas.get(c.parentId) ?? []), c]);
  for (const lista of hijas.values()) lista.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "es"));

  const nodos: NodoCategoria[] = [];
  const visitar = (c: Fila, nivel: number, padre: string) => {
    const ruta = padre ? `${padre} › ${c.name}` : c.name;
    const productos = new Set(rama(c.id, categorias).flatMap((id) => porCategoria.get(id) ?? [])).size;
    if (productos === 0) return;
    nodos.push({ id: c.id, name: c.name, ruta, nivel, productos });
    for (const h of hijas.get(c.id) ?? []) visitar(h, nivel + 1, ruta);
  };
  for (const raiz of hijas.get(null) ?? []) visitar(raiz, 0, "");

  return { nodos, sinCategoria, total };
}
