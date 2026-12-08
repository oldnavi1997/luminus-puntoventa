import { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { PATRON_CONVERSION } from "@/lib/conversion";

/**
 * Estadísticas de Insights (web `/insights` y la app), portadas de adamantio.
 *
 * La fuente es `SaleDocument`: cada pedido web pagado deja su nota de venta
 * (`channel = 'WEB'`), así que mostrador y web están ahí una sola vez. Consultar
 * también `Order` duplicaría la web.
 *
 * Qué cuenta como venta:
 * - Los mismos estados que el Dashboard (ACCEPTED, PENDING, PARTIAL). Un
 *   adelanto cuenta por el total del pedido: aquí se mide lo vendido, no la caja.
 * - **Sin las conversiones.** Convertir una nota emite un comprobante nuevo
 *   sobre la misma venta; contarlo duplicaría importe, unidades y productos.
 */

export const PERIODOS = [
  { dias: 30, etiqueta: "30 días" },
  { dias: 90, etiqueta: "90 días" },
  { dias: 365, etiqueta: "12 meses" },
  { dias: 0, etiqueta: "Todo" },
] as const;

export const PERIODO_DEFECTO = 90;
const TZ = "America/Lima";
/** Ventana fija para estimar el ritmo de venta, sea cual sea el período elegido. */
export const VENTANA_RITMO = 90;
/** «Por reponer»: lo que se agotaría en estos días o menos al ritmo actual. */
const HORIZONTE_REPONER = 30;
const DIA_MS = 86_400_000;

export function diasValidos(valor: string | null | undefined): number {
  if (valor === null || valor === undefined || valor === "") return PERIODO_DEFECTO;
  const n = Number(valor);
  return PERIODOS.some((p) => p.dias === n) ? n : PERIODO_DEFECTO;
}

export type Resumen = { ventas: number; total: number; web: number; totalWeb: number; unidades: number };
export type TopProducto = {
  id: string;
  name: string;
  sku: string | null;
  image: string | null;
  uds: number;
  ingresos: number;
  web: number;
  stockTienda: number;
  stockAlmacen: number;
  trackInventory: boolean;
};
export type FilaMes = { mes: string; tienda: number; web: number };
export type FilaConteo = { clave: string; n: number; total: number };
export type EnRiesgo = {
  id: string;
  name: string;
  sku: string | null;
  image: string | null;
  stock: number;
  uds: number;
  dias: number;
};
/** Unidades en SQL: tienda + almacén, no la columna `stock` (ver `stockTotal`). */
const STOCK = Prisma.sql`(greatest(p."stockTienda", 0) + greatest(p."stockAlmacen", 0))`;

export type Dormido = { id: string; name: string; sku: string | null; image: string | null; stock: number };

/** Filtro común de "qué es una venta" sobre el alias `s`. */
function esVenta() {
  return Prisma.sql`s.status::text IN ('ACCEPTED', 'PENDING', 'PARTIAL')
    AND NOT (coalesce(s.notes, '') ~ ${PATRON_CONVERSION})`;
}

function ventana(desde: Date | null, hasta: Date | null) {
  return Prisma.sql`${desde ? Prisma.sql`AND s."createdAt" >= ${desde}` : Prisma.empty}
    ${hasta ? Prisma.sql`AND s."createdAt" < ${hasta}` : Prisma.empty}`;
}

function resumen(desde: Date | null, hasta: Date | null) {
  // Las unidades van en subconsulta: unir los ítems aquí multiplicaría `total`.
  return prisma.$queryRaw<Resumen[]>`
    SELECT count(*)::int AS ventas,
           coalesce(sum(s.total), 0)::float8 AS total,
           (count(*) FILTER (WHERE s.channel = 'WEB'))::int AS web,
           coalesce(sum(s.total) FILTER (WHERE s.channel = 'WEB'), 0)::float8 AS "totalWeb",
           coalesce((SELECT sum(i.quantity) FROM "SaleDocumentItem" i
                     JOIN "SaleDocument" s ON s.id = i."documentId"
                     WHERE ${esVenta()} ${ventana(desde, hasta)}), 0)::int AS unidades
    FROM "SaleDocument" s WHERE ${esVenta()} ${ventana(desde, hasta)}`.then((r) => r[0]);
}

export async function getInsights(dias: number) {
  const ahora = new Date();
  const desde = dias > 0 ? new Date(ahora.getTime() - dias * DIA_MS) : null;
  const anterior = desde ? new Date(desde.getTime() - dias * DIA_MS) : null;
  const inicioRitmo = new Date(ahora.getTime() - VENTANA_RITMO * DIA_MS);
  const filtro = ventana(desde, null);

  const [actual, previo, top, meses, diasSemana, horas, vendedores, riesgo, dormidos, dormidosTotal] =
    await Promise.all([
      resumen(desde, null),
      anterior ? resumen(anterior, desde) : null,
      prisma.$queryRaw<TopProducto[]>`
        SELECT p.id, p.name, p.sku, p.images[1] AS image,
               sum(i.quantity)::int AS uds, sum(i."lineTotal")::float8 AS ingresos,
               coalesce(sum(i.quantity) FILTER (WHERE s.channel = 'WEB'), 0)::int AS web,
               p."stockTienda", p."stockAlmacen", p."trackInventory"
        FROM "SaleDocumentItem" i
        JOIN "SaleDocument" s ON s.id = i."documentId"
        JOIN "Product" p ON p.id = i."productId"
        WHERE ${esVenta()} ${filtro}
        GROUP BY p.id ORDER BY uds DESC, ingresos DESC LIMIT 15`,
      // Siempre los últimos 12 meses con ventas: la tendencia no depende del período.
      prisma.$queryRaw<FilaMes[]>`
        SELECT * FROM (
          SELECT to_char(s."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${TZ}, 'YYYY-MM') AS mes,
                 coalesce(sum(s.total) FILTER (WHERE s.channel <> 'WEB'), 0)::float8 AS tienda,
                 coalesce(sum(s.total) FILTER (WHERE s.channel = 'WEB'), 0)::float8 AS web
          FROM "SaleDocument" s WHERE ${esVenta()} GROUP BY 1 ORDER BY 1 DESC LIMIT 12
        ) m ORDER BY mes`,
      prisma.$queryRaw<FilaConteo[]>`
        SELECT extract(isodow FROM s."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${TZ})::int::text AS clave,
               count(*)::int AS n, coalesce(sum(s.total), 0)::float8 AS total
        FROM "SaleDocument" s WHERE ${esVenta()} AND s.channel <> 'WEB' ${filtro} GROUP BY 1 ORDER BY 1`,
      // Hora del mostrador: una compra web no dice cuándo hay gente en la tienda.
      prisma.$queryRaw<FilaConteo[]>`
        SELECT extract(hour FROM s."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${TZ})::int::text AS clave,
               count(*)::int AS n, coalesce(sum(s.total), 0)::float8 AS total
        FROM "SaleDocument" s WHERE ${esVenta()} AND s.channel <> 'WEB' ${filtro}
        GROUP BY 1 ORDER BY min(extract(hour FROM s."createdAt" AT TIME ZONE 'UTC' AT TIME ZONE ${TZ}))`,
      // Las ventas web las firma un usuario de sistema: no son de nadie del mostrador.
      prisma.$queryRaw<FilaConteo[]>`
        SELECT coalesce(nullif(u.name, ''), u.email) AS clave, count(*)::int AS n,
               coalesce(sum(s.total), 0)::float8 AS total
        FROM "SaleDocument" s JOIN "User" u ON u.id = s."cashierId"
        WHERE ${esVenta()} AND s.channel <> 'WEB' ${filtro} GROUP BY 1 ORDER BY total DESC`,
      // Con menos de 2 unidades vendidas no hay ritmo que proyectar. Solo lo que
      // lleva inventario: una luna o un servicio no se agotan.
      prisma.$queryRaw<EnRiesgo[]>`
        SELECT p.id, p.name, p.sku, p.images[1] AS image, ${STOCK}::int AS stock, r.uds,
               round(${STOCK} * ${VENTANA_RITMO}::numeric / r.uds)::int AS dias
        FROM "Product" p
        JOIN (SELECT i."productId", sum(i.quantity)::int AS uds
              FROM "SaleDocumentItem" i JOIN "SaleDocument" s ON s.id = i."documentId"
              WHERE ${esVenta()} AND s."createdAt" >= ${inicioRitmo} GROUP BY 1) r ON r."productId" = p.id
        WHERE p.active AND p."trackInventory" AND r.uds >= 2
          AND ${STOCK} * ${VENTANA_RITMO}::numeric / r.uds <= ${HORIZONTE_REPONER}
        ORDER BY dias, r.uds DESC LIMIT 10`,
      prisma.$queryRaw<Dormido[]>`
        SELECT p.id, p.name, p.sku, p.images[1] AS image, ${STOCK}::int AS stock FROM "Product" p
        WHERE p.active AND p."trackInventory" AND ${STOCK} > 0 AND NOT EXISTS (
          SELECT 1 FROM "SaleDocumentItem" i JOIN "SaleDocument" s ON s.id = i."documentId"
          WHERE i."productId" = p.id AND ${esVenta()} AND s."createdAt" >= ${inicioRitmo})
        ORDER BY ${STOCK} DESC, p.name LIMIT 10`,
      prisma.$queryRaw<{ n: number; uds: number }[]>`
        SELECT count(*)::int AS n, coalesce(sum(${STOCK}), 0)::int AS uds FROM "Product" p
        WHERE p.active AND p."trackInventory" AND ${STOCK} > 0 AND NOT EXISTS (
          SELECT 1 FROM "SaleDocumentItem" i JOIN "SaleDocument" s ON s.id = i."documentId"
          WHERE i."productId" = p.id AND ${esVenta()} AND s."createdAt" >= ${inicioRitmo})`.then((r) => r[0]),
    ]);

  const base = {
    dias,
    actual,
    previo,
    top,
    meses,
    diasSemana,
    horas,
    vendedores,
    riesgo,
    dormidos,
    dormidosTotal,
    ventanaRitmo: VENTANA_RITMO,
    horizonteReponer: HORIZONTE_REPONER,
  };
  return { ...base, lecturas: lecturas(base) };
}

export type Insights = Awaited<ReturnType<typeof getInsights>>;

// ─── Lectura rápida ──────────────────────────────────────────────────────────

const DIAS_SEMANA = ["", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

function pct(parte: number, total: number) {
  return total > 0 ? Math.round((parte / total) * 100) : 0;
}

/**
 * Las frases de «Lectura rápida». Se arman en el servidor para que la web y la
 * app digan exactamente lo mismo.
 */
interface DatosLectura {
  actual: Resumen;
  top: TopProducto[];
  diasSemana: FilaConteo[];
  horas: FilaConteo[];
  riesgo: EnRiesgo[];
  dormidosTotal: { n: number; uds: number };
  ventanaRitmo: number;
  horizonteReponer: number;
}

export function lecturas(d: DatosLectura): string[] {
  const mejorDia = [...d.diasSemana].sort((a, b) => b.n - a.n)[0];
  const mejorHora = [...d.horas].sort((a, b) => b.n - a.n)[0];
  const top = d.top[0];
  return [
    top && `Lo más vendido es ${top.name}, con ${top.uds} ${top.uds === 1 ? "unidad" : "unidades"}.`,
    d.actual.total > 0 && `La web representa el ${pct(d.actual.totalWeb, d.actual.total)}% de lo vendido.`,
    mejorDia && `En tienda, el día con más ventas es el ${DIAS_SEMANA[Number(mejorDia.clave)]}.`,
    mejorHora && `La hora con más ventas en tienda es de ${mejorHora.clave}:00 a ${Number(mejorHora.clave) + 1}:00.`,
    d.riesgo.length > 0 &&
      `${d.riesgo.length} ${d.riesgo.length === 1 ? "producto con demanda se agotaría" : "productos con demanda se agotarían"} en ${d.horizonteReponer} días o menos.`,
    d.dormidosTotal.n > 0 &&
      `${d.dormidosTotal.n} productos activos (${d.dormidosTotal.uds} unidades) no se venden hace ${d.ventanaRitmo} días.`,
  ].filter((x): x is string => typeof x === "string");
}
