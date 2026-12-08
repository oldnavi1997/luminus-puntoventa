"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Package } from "lucide-react";
import { ModuleHeader } from "@/components/layout/ModuleHeader";
import { KpiCard } from "@/components/dashboard/KpiCard";
import { formatPEN } from "@/lib/utils";
import type { Insights, FilaConteo } from "@/lib/insights";

/**
 * Insights de ventas, portado de adamantio (`/admin/insights`). Complementa al
 * Dashboard, que ya cubre el día a día (métodos de pago, categorías, stock
 * bajo): aquí van las tendencias y lo que conviene hacer con el inventario.
 */

const PERIODOS = [
  { dias: 30, etiqueta: "30 días" },
  { dias: 90, etiqueta: "90 días" },
  { dias: 365, etiqueta: "12 meses" },
  { dias: 0, etiqueta: "Todo" },
] as const;

const DIAS = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

function etiquetaMes(mes: string) {
  const [anio, m] = mes.split("-");
  return `${MESES[Number(m) - 1]} ${anio.slice(2)}`;
}

function pct(parte: number, total: number) {
  return total > 0 ? Math.round((parte / total) * 100) : 0;
}

/** Variación porcentual, o null si no hay período anterior con qué comparar. */
function variacion(actual: number, previo: number | undefined): number | null {
  if (previo === undefined || previo <= 0) return null;
  return ((actual - previo) / previo) * 100;
}

function Panel({ titulo, nota, children }: { titulo: string; nota?: string; children: React.ReactNode }) {
  return (
    <section className="bg-surface border border-border rounded-xl p-5">
      <h3 className="text-[14px] font-semibold text-ink">{titulo}</h3>
      {nota && <p className="text-[12px] text-ink-3 mt-0.5">{nota}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Vacio() {
  return <p className="py-6 text-center text-[13px] text-ink-4">Sin datos en este período.</p>;
}

function Barra({ valor, max, color = "bg-accent" }: { valor: number; max: number; color?: string }) {
  return (
    <div className="h-2 flex-1 min-w-0 bg-surface-light rounded-full overflow-hidden">
      <div className={`h-full ${color} rounded-full`} style={{ width: `${pct(valor, max)}%` }} />
    </div>
  );
}

function Conteos({ filas, etiqueta }: { filas: FilaConteo[]; etiqueta?: (c: string) => string }) {
  if (filas.length === 0) return <Vacio />;
  const max = Math.max(...filas.map((f) => f.n));
  return (
    <ul className="space-y-2.5">
      {filas.map((f) => (
        <li key={f.clave} className="flex items-center gap-3 text-[12.5px]" title={formatPEN(f.total)}>
          <span className="w-24 shrink-0 truncate text-ink-2">{etiqueta ? etiqueta(f.clave) : f.clave}</span>
          <Barra valor={f.n} max={max} />
          <span className="w-8 shrink-0 text-right font-mono text-ink">{f.n}</span>
        </li>
      ))}
    </ul>
  );
}

function Foto({ src }: { src: string | null }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" className="w-9 h-9 rounded-lg object-cover bg-surface-dark shrink-0" />
  ) : (
    <div className="w-9 h-9 rounded-lg bg-surface-dark flex items-center justify-center shrink-0">
      <Package size={14} className="text-ink-4" />
    </div>
  );
}

function FilaProducto({ nombre, sku, foto, detalle }: { nombre: string; sku: string | null; foto: string | null; detalle: string }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <Foto src={foto} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] text-ink truncate">{nombre}</p>
        <p className="text-[11.5px] text-ink-3">
          {sku && <span className="font-mono">{sku} · </span>}
          {detalle}
        </p>
      </div>
    </li>
  );
}

export function InsightsView() {
  const [dias, setDias] = useState(90);
  const [data, setData] = useState<Insights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Cambiar de período rápido dispara varias peticiones: la tardía no pisa a la última.
    const ctrl = new AbortController();
    fetch(`/api/insights?dias=${dias}`, { signal: ctrl.signal })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? "No se pudieron cargar los insights");
        return body as Insights;
      })
      .then((d) => {
        setData(d);
        setError(null);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (e instanceof Error && e.name === "AbortError") return;
        setError(e instanceof Error ? e.message : "No se pudieron cargar los insights");
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [dias]);

  const selector = (
    <nav aria-label="Período" className="flex bg-surface-light border border-border rounded-lg p-0.5 gap-0.5">
      {PERIODOS.map((p) => (
        <button
          key={p.dias}
          onClick={() => {
            if (p.dias === dias) return;
            setLoading(true);
            setDias(p.dias);
          }}
          aria-current={p.dias === dias ? "page" : undefined}
          className={`px-3 py-1 rounded-md text-[12px] font-medium transition-colors ${
            p.dias === dias ? "bg-surface shadow-sm text-ink" : "text-ink-3 hover:text-ink"
          }`}
        >
          {p.etiqueta}
        </button>
      ))}
    </nav>
  );
  const cabecera = <ModuleHeader title="Insights" subtitle="Tienda y web, sin contar dos veces una venta convertida" right={selector} />;

  if (!data) {
    return (
      <div className="flex flex-col h-full">
        {cabecera}
        <div className="flex-1 flex items-center justify-center text-ink-3 text-[13px]">
          {error ?? "Cargando insights…"}
        </div>
      </div>
    );
  }

  const { actual, previo } = data;
  const ticket = actual.ventas > 0 ? actual.total / actual.ventas : 0;
  const ticketPrevio = previo && previo.ventas > 0 ? previo.total / previo.ventas : undefined;
  const maxMes = Math.max(0, ...data.meses.map((m) => m.tienda + m.web));
  const maxVendedor = Math.max(0, ...data.vendedores.map((v) => v.total));
  const sufijo = "vs. período anterior";

  return (
    <div className="flex flex-col h-full">
      {cabecera}

      <div className={`flex-1 overflow-auto p-4 md:p-6 space-y-4 transition-opacity ${loading ? "opacity-60" : ""}`}>
        {error && (
          <div className="bg-danger-soft border border-danger/30 text-danger rounded-xl px-4 py-3 text-[13px]">{error}</div>
        )}

        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          <KpiCard label="Vendido" value={formatPEN(actual.total)} delta={variacion(actual.total, previo?.total)} deltaSuffix={sufijo} />
          <KpiCard label="Ventas" value={String(actual.ventas)} delta={variacion(actual.ventas, previo?.ventas)} deltaSuffix={sufijo} />
          <KpiCard label="Ticket promedio" value={formatPEN(ticket)} delta={variacion(ticket, ticketPrevio)} deltaSuffix={sufijo} />
          <KpiCard label="Unidades" value={String(actual.unidades)} delta={variacion(actual.unidades, previo?.unidades)} deltaSuffix={sufijo} />
        </div>

        {data.lecturas.length > 0 && (
          <Panel titulo="Lectura rápida">
            <ul className="grid md:grid-cols-2 gap-x-8 gap-y-2 text-[13px] text-ink-2 list-disc pl-4">
              {data.lecturas.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Panel>
        )}

        <Panel titulo="Productos más vendidos" nota="Por unidades. El stock es el de hoy.">
          {data.top.length === 0 ? (
            <Vacio />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[10.5px] uppercase tracking-[0.06em] text-ink-4">
                    <th className="pb-2 pr-3 font-medium">#</th>
                    <th className="pb-2 pr-3 font-medium">Producto</th>
                    <th className="pb-2 pr-3 font-medium text-right">Unidades</th>
                    <th className="pb-2 pr-3 font-medium text-right">Web</th>
                    <th className="pb-2 pr-3 font-medium text-right">Ingresos</th>
                    <th className="pb-2 font-medium text-right">Stock T / A</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {data.top.map((p, i) => (
                    <tr key={p.id} className="border-t border-border">
                      <td className="py-2 pr-3 text-ink-4">{i + 1}</td>
                      <td className="py-2 pr-3 font-sans">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Foto src={p.image} />
                          <div className="min-w-0">
                            <p className="truncate text-ink">{p.name}</p>
                            {p.sku && <p className="text-[11px] text-ink-4 font-mono">{p.sku}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="py-2 pr-3 text-right text-ink">{p.uds}</td>
                      <td className="py-2 pr-3 text-right text-ink-3">{p.web || "—"}</td>
                      <td className="py-2 pr-3 text-right text-ink">{formatPEN(p.ingresos)}</td>
                      <td className="py-2 text-right text-ink-3">
                        {p.trackInventory ? `${p.stockTienda} / ${p.stockAlmacen}` : "∞"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <div className="grid lg:grid-cols-2 gap-4">
          <Panel titulo="Vendido por mes" nota="Últimos 12 meses con ventas, sin importar el período elegido.">
            {data.meses.length === 0 ? (
              <Vacio />
            ) : (
              <>
                <div className="mb-3 flex gap-4 text-[11.5px] text-ink-3">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent" />Tienda</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-success" />Web</span>
                </div>
                <ul className="space-y-2">
                  {data.meses.map((m) => (
                    <li key={m.mes} className="flex items-center gap-3 text-[12.5px]" title={`Tienda ${formatPEN(m.tienda)} · Web ${formatPEN(m.web)}`}>
                      <span className="w-12 shrink-0 text-ink-2">{etiquetaMes(m.mes)}</span>
                      <div className="flex h-2 flex-1 min-w-0 gap-[2px]">
                        {m.tienda > 0 && <div className="h-full bg-accent rounded-l-full" style={{ width: `${(m.tienda / maxMes) * 100}%` }} />}
                        {m.web > 0 && <div className="h-full bg-success rounded-r-full" style={{ width: `${(m.web / maxMes) * 100}%` }} />}
                      </div>
                      <span className="w-24 shrink-0 text-right font-mono text-ink">{formatPEN(m.tienda + m.web)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Panel>

          <Panel titulo="Por vendedor" nota="Ventas de mostrador; las web no son de nadie de la tienda.">
            {data.vendedores.length === 0 ? (
              <Vacio />
            ) : (
              <ul className="space-y-2.5">
                {data.vendedores.map((v) => (
                  <li key={v.clave} className="flex items-center gap-3 text-[12.5px]" title={`${v.n} ventas`}>
                    <span className="w-28 shrink-0 truncate text-ink-2">{v.clave}</span>
                    <Barra valor={v.total} max={maxVendedor} />
                    <span className="w-24 shrink-0 text-right font-mono text-ink">{formatPEN(v.total)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            titulo="Por reponer"
            nota={`Se agotarían en ${data.horizonteReponer} días o menos, al ritmo de los últimos ${data.ventanaRitmo} días.`}
          >
            {data.riesgo.length === 0 ? (
              <Vacio />
            ) : (
              <ul className="divide-y divide-border">
                {data.riesgo.map((p) => (
                  <FilaProducto
                    key={p.id}
                    nombre={p.name}
                    sku={p.sku}
                    foto={p.image}
                    detalle={`${p.stock <= 0 ? "Agotado" : `${p.stock} en stock · ~${p.dias} días`} · ${p.uds} vendidas`}
                  />
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            titulo="Stock sin movimiento"
            nota={`Activos con stock y sin ventas en ${data.ventanaRitmo} días: ${data.dormidosTotal.n} productos, ${data.dormidosTotal.uds} unidades. Los de más stock:`}
          >
            {data.dormidos.length === 0 ? (
              <Vacio />
            ) : (
              <ul className="divide-y divide-border">
                {data.dormidos.map((p) => (
                  <FilaProducto key={p.id} nombre={p.name} sku={p.sku} foto={p.image} detalle={`${p.stock} en stock`} />
                ))}
              </ul>
            )}
            <Link href="/inventario" className="inline-block mt-3 text-[12px] text-accent hover:underline">
              Ir al inventario →
            </Link>
          </Panel>

          <Panel titulo="Ventas por día de la semana" nota="Solo tienda, hora de Perú.">
            <Conteos filas={data.diasSemana} etiqueta={(c) => DIAS[Number(c)]} />
          </Panel>

          <Panel titulo="Ventas por hora" nota="Solo tienda, hora de Perú.">
            <Conteos filas={data.horas} etiqueta={(c) => `${c.padStart(2, "0")}:00`} />
          </Panel>
        </div>
      </div>
    </div>
  );
}
