"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, ChevronDown, X } from "lucide-react";
import { ModuleHeader } from "@/components/layout/ModuleHeader";
import { formatPEN } from "@/lib/utils";
import type { FilaPlanilla } from "@/lib/planilla-datos";
import type { Contrato, DiaAsistencia, EstadoDia, Quincena, TipoAjuste } from "@/lib/planilla";

/**
 * Planilla de cajeros: asistencia de la quincena (sale de las sesiones de caja)
 * y lo que le toca cobrar a cada uno. Solo ADMIN.
 */

interface Respuesta {
  quincena: Quincena;
  hoy: string;
  filas: FilaPlanilla[];
}

const MESES = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DIAS_CORTOS = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sá"];

export const TIPO_PAGO_LABEL: Record<Contrato["tipoPago"], string> = {
  FIJO: "Sueldo fijo",
  POR_HORA: "Por hora",
  FIJO_COMISION: "Fijo + comisión",
};

const ESTADO: Record<EstadoDia, { label: string; cls: string }> = {
  PRESENTE: { label: "Asistió", cls: "bg-success-soft text-success" },
  TARDANZA: { label: "Tarde", cls: "bg-warning-soft text-warning" },
  FALTA: { label: "Falta", cls: "bg-danger-soft text-danger" },
  DESCANSO: { label: "Descanso", cls: "bg-surface-light text-ink-4" },
  PENDIENTE: { label: "—", cls: "bg-surface-light text-ink-4" },
};

function etiquetaQuincena(q: Quincena) {
  const [y, m, d1] = q.desde.split("-");
  const d2 = q.hasta.slice(8);
  return `${Number(d1)}–${Number(d2)} ${MESES[Number(m) - 1]} ${y}`;
}

function sumarDia(fecha: string, n: number) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function hora(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("es-PE", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit" });
}

async function pedir(url: string, init?: RequestInit) {
  const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error ?? "No se pudo completar");
  return body;
}

export function PlanillaView() {
  const [fecha, setFecha] = useState<string | null>(null);
  const [data, setData] = useState<Respuesta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [editando, setEditando] = useState<FilaPlanilla | null>(null);

  // Subirlo vuelve a pedir la planilla (tras un pago, un contrato o una corrección).
  const [version, setVersion] = useState(0);
  const cargar = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    // Cambiar rápido de quincena dispara varias peticiones: la tardía no pisa a la última.
    const ctrl = new AbortController();
    pedir(`/api/planilla${fecha ? `?fecha=${fecha}` : ""}`, { signal: ctrl.signal })
      .then((body) => {
        setData(body);
        setError(null);
      })
      .catch((e: unknown) => {
        if (e instanceof Error && e.name === "AbortError") return;
        setError(e instanceof Error ? e.message : "No se pudo cargar la planilla");
      });
    return () => ctrl.abort();
  }, [fecha, version]);

  const q = data?.quincena;
  const esActual = !!data && !!q && data.hoy >= q.desde && data.hoy <= q.hasta;

  const selector = q && (
    <div className="flex items-center gap-1 bg-surface-light border border-border rounded-lg p-0.5">
      <button onClick={() => setFecha(sumarDia(q.desde, -1))} className="p-1.5 rounded-md hover:bg-surface" aria-label="Quincena anterior">
        <ChevronLeft size={14} />
      </button>
      <span className="px-2 text-[12.5px] font-medium min-w-[120px] text-center">{etiquetaQuincena(q)}</span>
      <button
        onClick={() => setFecha(sumarDia(q.hasta, 1))}
        disabled={esActual}
        className="p-1.5 rounded-md hover:bg-surface disabled:opacity-30"
        aria-label="Quincena siguiente"
      >
        <ChevronRight size={14} />
      </button>
    </div>
  );

  const totalPlanilla = (data?.filas ?? []).reduce((s, f) => s + (f.pago?.monto ?? f.liquidacion?.pago.total ?? 0), 0);

  return (
    <div className="flex flex-col h-full">
      <ModuleHeader title="Planilla" subtitle="Asistencia por sesiones de caja y sueldo de la quincena" right={selector} />

      <div className="flex-1 overflow-auto p-4 md:p-6 space-y-3">
        {error && <div className="bg-danger-soft border border-danger/30 text-danger rounded-xl px-4 py-3 text-[13px]">{error}</div>}
        {!data && !error && <p className="text-center text-ink-3 text-[13px] py-10">Cargando planilla…</p>}

        {data && (
          <>
            <div className="flex items-baseline justify-between px-1">
              <p className="text-[12px] text-ink-3">
                {data.filas.length} cajero{data.filas.length === 1 ? "" : "s"} · {esActual ? "quincena en curso, el monto puede cambiar" : "quincena cerrada"}
              </p>
              <p className="text-[13px] text-ink-2">
                Total planilla <span className="font-mono font-semibold text-ink">{formatPEN(totalPlanilla)}</span>
              </p>
            </div>
            {data.filas.length === 0 && (
              <p className="text-center text-ink-3 text-[13px] py-10">No hay usuarios con rol de cajero.</p>
            )}
            {data.filas.map((f) => (
              <TarjetaCajero
                key={f.userId}
                fila={f}
                quincena={data.quincena}
                hoy={data.hoy}
                abierta={abierto === f.userId}
                onToggle={() => setAbierto(abierto === f.userId ? null : f.userId)}
                onContrato={() => setEditando(f)}
                onCambio={cargar}
                onError={setError}
              />
            ))}
          </>
        )}
      </div>

      {editando && (
        <ContratoModal
          fila={editando}
          onClose={() => setEditando(null)}
          onGuardado={() => {
            setEditando(null);
            cargar();
          }}
        />
      )}
    </div>
  );
}

function TarjetaCajero({
  fila, quincena, hoy, abierta, onToggle, onContrato, onCambio, onError,
}: {
  fila: FilaPlanilla;
  quincena: Quincena;
  hoy: string;
  abierta: boolean;
  onToggle: () => void;
  onContrato: () => void;
  onCambio: () => void;
  onError: (m: string) => void;
}) {
  const [ocupado, setOcupado] = useState(false);
  const l = fila.liquidacion;
  const c = fila.contrato;

  async function pagar() {
    if (!l) return;
    if (!confirm(`¿Registrar el pago de ${formatPEN(l.pago.total)} a ${fila.nombre} por ${etiquetaQuincena(quincena)}?`)) return;
    setOcupado(true);
    try {
      await pedir("/api/planilla/pago", { method: "POST", body: JSON.stringify({ userId: fila.userId, fecha: quincena.desde }) });
      onCambio();
    } catch (e) {
      onError(e instanceof Error ? e.message : "No se pudo registrar el pago");
    } finally {
      setOcupado(false);
    }
  }

  async function anularPago() {
    if (!fila.pago || !confirm("¿Anular este pago? La quincena vuelve a quedar abierta.")) return;
    setOcupado(true);
    try {
      await pedir(`/api/planilla/pago/${fila.pago.id}`, { method: "DELETE" });
      onCambio();
    } catch (e) {
      onError(e instanceof Error ? e.message : "No se pudo anular el pago");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="bg-surface border border-border rounded-xl">
      <div className="p-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="min-w-[160px]">
          <p className="text-[14px] font-semibold text-ink">{fila.nombre}</p>
          <p className="text-[11.5px] text-ink-3">
            {c ? `${TIPO_PAGO_LABEL[c.tipoPago]} · entra ${c.horaEntrada}` : "Sin contrato"}
            {c && !c.activo && " · inactivo"}
          </p>
        </div>

        {l ? (
          <>
            <div className="flex gap-4 text-[12px]">
              <Dato label="Asistió" valor={`${l.resumen.asistidos}/${l.resumen.diasLaborables}`} />
              <Dato label="Faltas" valor={String(l.resumen.faltas)} tono={l.resumen.faltas ? "text-danger" : undefined} />
              <Dato label="Tardanzas" valor={String(l.resumen.tardanzas)} tono={l.resumen.tardanzas ? "text-warning" : undefined} />
              <Dato label="Horas" valor={l.resumen.horas.toFixed(1)} />
            </div>
            <div className="ml-auto text-right">
              <p className="text-[11px] text-ink-3">{fila.pago ? "Pagado" : "A pagar"}</p>
              <p className="font-mono text-[17px] font-semibold text-ink">{formatPEN(fila.pago?.monto ?? l.pago.total)}</p>
            </div>
          </>
        ) : (
          <p className="ml-auto text-[12px] text-ink-3">Define su contrato para calcular asistencia y sueldo.</p>
        )}

        <div className="flex gap-2 w-full md:w-auto">
          <button onClick={onContrato} className="px-3 py-1.5 rounded-lg border border-border text-[12px] hover:bg-surface-light">
            Contrato
          </button>
          {l && !fila.pago && quincena.desde <= hoy && (
            <button
              onClick={pagar}
              disabled={ocupado}
              className="px-3 py-1.5 rounded-lg bg-accent text-white text-[12px] font-medium disabled:opacity-50"
            >
              Registrar pago
            </button>
          )}
          {fila.pago && (
            <button onClick={anularPago} disabled={ocupado} className="px-3 py-1.5 rounded-lg border border-danger/30 text-danger text-[12px] disabled:opacity-50">
              Anular pago
            </button>
          )}
          {l && (
            <button onClick={onToggle} className="px-2 py-1.5 rounded-lg border border-border hover:bg-surface-light" aria-label="Ver días">
              <ChevronDown size={14} className={`transition-transform ${abierta ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {l && abierta && (
        <div className="border-t border-border p-4 grid lg:grid-cols-[1fr_260px] gap-5">
          <div className="overflow-x-auto">
            <table className="w-full text-[12.5px]">
              <thead>
                <tr className="text-left text-[11px] text-ink-3 uppercase tracking-wide">
                  <th className="py-1.5 pr-3 font-medium">Día</th>
                  <th className="py-1.5 pr-3 font-medium">Estado</th>
                  <th className="py-1.5 pr-3 font-medium">Entrada</th>
                  <th className="py-1.5 pr-3 font-medium">Salida</th>
                  <th className="py-1.5 pr-3 font-medium text-right">Horas</th>
                  <th className="py-1.5 font-medium">Corregir</th>
                </tr>
              </thead>
              <tbody>
                {l.dias.map((d) => (
                  <FilaDia key={d.fecha} dia={d} userId={fila.userId} bloqueado={!!fila.pago} onCambio={onCambio} onError={onError} />
                ))}
              </tbody>
            </table>
          </div>

          <div className="bg-surface-light rounded-xl p-4 text-[12.5px] space-y-1.5 self-start">
            <p className="text-[11px] text-ink-3 uppercase tracking-wide mb-2">Cálculo</p>
            {l.pago.tipoPago === "POR_HORA" ? (
              <Linea k={`${l.resumen.horas.toFixed(2)} h × ${formatPEN(c?.tarifaHora ?? 0)}`} v={formatPEN(l.pago.base)} />
            ) : (
              <>
                <Linea k="Sueldo de la quincena" v={formatPEN(l.pago.base)} />
                {l.pago.descuentoFaltas > 0 && (
                  <Linea k={`${l.resumen.faltas} falta(s) × ${formatPEN(l.pago.valorDia)}`} v={`−${formatPEN(l.pago.descuentoFaltas)}`} tono="text-danger" />
                )}
                {l.pago.descuentoTardanzas > 0 && (
                  <Linea k={`${l.resumen.tardanzas} tardanza(s)`} v={`−${formatPEN(l.pago.descuentoTardanzas)}`} tono="text-danger" />
                )}
                {l.pago.tipoPago === "FIJO_COMISION" && (
                  <Linea k={`${c?.comisionPct ?? 0}% de ${formatPEN(l.pago.ventas)} vendidos`} v={`+${formatPEN(l.pago.comision)}`} tono="text-success" />
                )}
              </>
            )}
            <div className="border-t border-border pt-1.5 mt-1.5">
              <Linea k="Total" v={formatPEN(l.pago.total)} fuerte />
            </div>
            {fila.pago && (
              <p className="text-[11.5px] text-ink-3 pt-1">
                Pagado el {new Date(fila.pago.pagadoAt).toLocaleDateString("es-PE", { timeZone: "America/Lima" })}
                {fila.pago.monto !== l.pago.total && ` · lo pagado (${formatPEN(fila.pago.monto)}) difiere del cálculo de hoy`}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const OPCIONES_AJUSTE: { valor: TipoAjuste; label: string }[] = [
  { valor: "PRESENTE", label: "Asistió (justificar)" },
  { valor: "TARDANZA", label: "Tardanza" },
  { valor: "FALTA", label: "Falta" },
];

function FilaDia({
  dia, userId, bloqueado, onCambio, onError,
}: {
  dia: DiaAsistencia;
  userId: string;
  bloqueado: boolean;
  onCambio: () => void;
  onError: (m: string) => void;
}) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  const e = ESTADO[dia.estado];
  const nombreDia = DIAS_CORTOS[new Date(`${dia.fecha}T12:00:00Z`).getUTCDay()];
  const revisar = dia.sinCierre || dia.cierreOtroDia;

  async function quitar() {
    try {
      await pedir("/api/planilla/ajuste", { method: "PUT", body: JSON.stringify({ userId, fecha: dia.fecha, tipo: null }) });
      onCambio();
    } catch (err) {
      onError(err instanceof Error ? err.message : "No se pudo quitar la corrección");
    }
  }

  return (
    <tr className={`border-t border-border ${!dia.laborable ? "text-ink-4" : ""}`}>
      <td className="py-1.5 pr-3 whitespace-nowrap">
        <span className="font-mono">{dia.fecha.slice(8)}</span> <span className="text-ink-3">{nombreDia}</span>
      </td>
      <td className="py-1.5 pr-3 whitespace-nowrap">
        <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium ${e.cls}`}>{e.label}</span>
        {dia.minutosTarde > 0 && <span className="text-[11px] text-warning ml-1">+{dia.minutosTarde} min</span>}
        {dia.ajustado && <span className="text-[10.5px] text-accent ml-1" title={dia.nota ?? undefined}>corregido</span>}
      </td>
      <td className="py-1.5 pr-3 font-mono">{hora(dia.entrada)}</td>
      <td className="py-1.5 pr-3 font-mono">
        {dia.sinCierre ? (
          <span className="text-warning">sin cierre</span>
        ) : dia.cierreOtroDia ? (
          <span className="text-warning" title="La caja se cerró otro día: fija las horas reales">cerró otro día</span>
        ) : (
          hora(dia.salida)
        )}
      </td>
      <td className="py-1.5 pr-3 font-mono text-right">{dia.horas ? dia.horas.toFixed(2) : "—"}</td>
      <td className="py-1.5 whitespace-nowrap">
        {!bloqueado && (
          <>
            <button
              onClick={() => setCorrigiendo(true)}
              className={`text-[12px] px-2 py-0.5 rounded-md border ${revisar ? "border-warning/40 text-warning" : "border-border text-ink-2"} hover:bg-surface-light`}
            >
              {revisar ? "Revisar" : "Corregir"}
            </button>
            {dia.ajustado && (
              <button onClick={quitar} className="text-[11.5px] text-ink-3 hover:text-danger ml-2">
                Quitar
              </button>
            )}
          </>
        )}
        {corrigiendo && (
          <CorreccionModal
            dia={dia}
            userId={userId}
            onClose={() => setCorrigiendo(false)}
            onGuardado={() => {
              setCorrigiendo(false);
              onCambio();
            }}
          />
        )}
      </td>
    </tr>
  );
}

function CorreccionModal({
  dia, userId, onClose, onGuardado,
}: {
  dia: DiaAsistencia;
  userId: string;
  onClose: () => void;
  onGuardado: () => void;
}) {
  const inicial: TipoAjuste =
    dia.estado === "FALTA" || dia.estado === "TARDANZA" || dia.estado === "PRESENTE" ? dia.estado : "PRESENTE";
  const [tipo, setTipo] = useState<TipoAjuste>(inicial);
  const [horas, setHoras] = useState(dia.ajustado && dia.horas ? String(dia.horas) : "");
  const [nota, setNota] = useState(dia.nota ?? "");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar() {
    let h: number | null = null;
    if (tipo !== "FALTA" && horas.trim() !== "") {
      h = Number(horas.replace(",", "."));
      if (!Number.isFinite(h) || h < 0 || h > 24) {
        setError("Las horas van de 0 a 24");
        return;
      }
    }
    setGuardando(true);
    try {
      await pedir("/api/planilla/ajuste", {
        method: "PUT",
        body: JSON.stringify({ userId, fecha: dia.fecha, tipo, horas: h, nota }),
      });
      onGuardado();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
      setGuardando(false);
    }
  }

  const fechaLarga = new Date(`${dia.fecha}T12:00:00Z`).toLocaleDateString("es-PE", {
    timeZone: "UTC", weekday: "long", day: "numeric", month: "long",
  });

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 whitespace-normal" onClick={onClose}>
      <div className="bg-surface rounded-2xl w-full max-w-sm p-5 space-y-4" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 className="text-[16px] font-semibold">Corregir día</h2>
          <p className="text-[12px] text-ink-3 first-letter:uppercase">{fechaLarga}</p>
        </div>
        {(dia.sinCierre || dia.cierreOtroDia) && (
          <p className="text-[12px] bg-warning-soft text-warning rounded-lg px-3 py-2">
            {dia.sinCierre ? "La caja quedó abierta y nunca se cerró." : "La caja se cerró otro día."} Escribe las horas que trabajó de verdad.
          </p>
        )}
        <div className="grid grid-cols-3 gap-1 bg-surface-light p-0.5 rounded-lg">
          {OPCIONES_AJUSTE.map((o) => (
            <button
              key={o.valor}
              onClick={() => setTipo(o.valor)}
              className={`py-1.5 rounded-md text-[12px] ${tipo === o.valor ? "bg-surface shadow-sm font-medium" : "text-ink-3"}`}
            >
              {o.label.replace(" (justificar)", "")}
            </button>
          ))}
        </div>
        {tipo !== "FALTA" && (
          <label className="block space-y-1">
            <span className="text-[11px] text-ink-3 uppercase tracking-wide">Horas trabajadas (opcional)</span>
            <input
              className="w-full border border-border rounded-lg px-3 py-2 text-[13px] bg-surface"
              inputMode="decimal"
              placeholder={dia.horas ? `Según la caja: ${dia.horas.toFixed(2)}` : "Según la caja"}
              value={horas}
              onChange={(e) => setHoras(e.target.value)}
            />
          </label>
        )}
        <label className="block space-y-1">
          <span className="text-[11px] text-ink-3 uppercase tracking-wide">Nota (opcional)</span>
          <input
            className="w-full border border-border rounded-lg px-3 py-2 text-[13px] bg-surface"
            placeholder="Ej.: cita médica, se olvidó cerrar caja"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
          />
        </label>
        {error && <p className="text-[12.5px] text-danger">{error}</p>}
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 py-2 rounded-lg border border-border text-[13px]">Cancelar</button>
          <button onClick={guardar} disabled={guardando} className="flex-1 py-2 rounded-lg bg-accent text-white text-[13px] font-medium disabled:opacity-50">
            {guardando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function Dato({ label, valor, tono }: { label: string; valor: string; tono?: string }) {
  return (
    <div>
      <p className="text-[10.5px] text-ink-3 uppercase tracking-wide">{label}</p>
      <p className={`font-mono text-[14px] ${tono ?? "text-ink"}`}>{valor}</p>
    </div>
  );
}

function Linea({ k, v, tono, fuerte }: { k: string; v: string; tono?: string; fuerte?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${fuerte ? "font-semibold text-ink" : "text-ink-2"}`}>
      <span>{k}</span>
      <span className={`font-mono ${tono ?? ""}`}>{v}</span>
    </div>
  );
}

function ContratoModal({ fila, onClose, onGuardado }: { fila: FilaPlanilla; onClose: () => void; onGuardado: () => void }) {
  const c = fila.contrato;
  const [tipoPago, setTipoPago] = useState<Contrato["tipoPago"]>(c?.tipoPago ?? "FIJO");
  const [sueldo, setSueldo] = useState(c?.sueldoQuincenal?.toString() ?? "");
  const [tarifa, setTarifa] = useState(c?.tarifaHora?.toString() ?? "");
  const [comision, setComision] = useState(c?.comisionPct?.toString() ?? "");
  const [horaEntrada, setHoraEntrada] = useState(c?.horaEntrada ?? "09:00");
  const [tolerancia, setTolerancia] = useState(String(c?.toleranciaMin ?? 10));
  const [dias, setDias] = useState<number[]>(c?.diasLaborables ?? [1, 2, 3, 4, 5, 6]);
  const [descTardanza, setDescTardanza] = useState(String(c?.descuentoTardanza ?? 0));
  const [activo, setActivo] = useState(c?.activo ?? true);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const num = (s: string) => (s.trim() === "" ? null : Number(s));

  async function guardar() {
    setGuardando(true);
    setError(null);
    try {
      await pedir(`/api/planilla/contrato/${fila.userId}`, {
        method: "PUT",
        body: JSON.stringify({
          activo,
          tipoPago,
          sueldoQuincenal: tipoPago === "POR_HORA" ? null : num(sueldo),
          tarifaHora: tipoPago === "POR_HORA" ? num(tarifa) : null,
          comisionPct: tipoPago === "FIJO_COMISION" ? num(comision) : null,
          horaEntrada,
          toleranciaMin: Number(tolerancia) || 0,
          diasLaborables: dias,
          descuentoTardanza: tipoPago === "POR_HORA" ? 0 : Number(descTardanza) || 0,
        }),
      });
      onGuardado();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar");
      setGuardando(false);
    }
  }

  const campo = "w-full border border-border rounded-lg px-3 py-2 text-[13px] bg-surface";
  const etiqueta = "text-[11px] text-ink-3 uppercase tracking-wide";

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-surface rounded-2xl w-full max-w-md p-5 space-y-4 max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[16px] font-semibold">Contrato</h2>
            <p className="text-[12px] text-ink-3">{fila.nombre}</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-full hover:bg-surface-light" aria-label="Cerrar">
            <X size={16} />
          </button>
        </div>

        <div className="space-y-1.5">
          <p className={etiqueta}>Cómo se le paga</p>
          <div className="grid grid-cols-3 gap-1 bg-surface-light p-0.5 rounded-lg">
            {(Object.keys(TIPO_PAGO_LABEL) as Contrato["tipoPago"][]).map((t) => (
              <button
                key={t}
                onClick={() => setTipoPago(t)}
                className={`py-1.5 rounded-md text-[12px] ${tipoPago === t ? "bg-surface shadow-sm font-medium" : "text-ink-3"}`}
              >
                {TIPO_PAGO_LABEL[t]}
              </button>
            ))}
          </div>
        </div>

        {tipoPago === "POR_HORA" ? (
          <label className="block space-y-1">
            <span className={etiqueta}>Tarifa por hora (S/)</span>
            <input className={campo} inputMode="decimal" value={tarifa} onChange={(e) => setTarifa(e.target.value)} />
          </label>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className={etiqueta}>Sueldo quincenal (S/)</span>
              <input className={campo} inputMode="decimal" value={sueldo} onChange={(e) => setSueldo(e.target.value)} />
            </label>
            <label className="block space-y-1">
              <span className={etiqueta}>Desc. por tardanza (S/)</span>
              <input className={campo} inputMode="decimal" value={descTardanza} onChange={(e) => setDescTardanza(e.target.value)} />
            </label>
            {tipoPago === "FIJO_COMISION" && (
              <label className="block space-y-1 col-span-2">
                <span className={etiqueta}>Comisión (% de lo vendido)</span>
                <input className={campo} inputMode="decimal" value={comision} onChange={(e) => setComision(e.target.value)} />
              </label>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className={etiqueta}>Hora de entrada</span>
            <input type="time" className={campo} value={horaEntrada} onChange={(e) => setHoraEntrada(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className={etiqueta}>Tolerancia (min)</span>
            <input className={campo} inputMode="numeric" value={tolerancia} onChange={(e) => setTolerancia(e.target.value)} />
          </label>
        </div>

        <div className="space-y-1.5">
          <p className={etiqueta}>Días que trabaja</p>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => {
              const on = dias.includes(d);
              return (
                <button
                  key={d}
                  onClick={() => setDias(on ? dias.filter((x) => x !== d) : [...dias, d])}
                  className={`flex-1 py-1.5 rounded-md text-[12px] border ${on ? "bg-accent text-white border-accent" : "border-border text-ink-3"}`}
                >
                  {DIAS_CORTOS[d]}
                </button>
              );
            })}
          </div>
          <p className="text-[11.5px] text-ink-3">
            {tipoPago === "POR_HORA"
              ? "Se paga por las horas con la caja abierta."
              : "Una falta descuenta un día: el sueldo entre los días que trabaja en la quincena."}
          </p>
        </div>

        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} />
          Activo
        </label>

        {error && <p className="text-[12.5px] text-danger">{error}</p>}

        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 py-2 rounded-lg border border-border text-[13px]">Cancelar</button>
          <button onClick={guardar} disabled={guardando} className="flex-1 py-2 rounded-lg bg-accent text-white text-[13px] font-medium disabled:opacity-50">
            {guardando ? "Guardando…" : "Guardar"}
          </button>
        </div>
      </div>
    </div>
  );
}
