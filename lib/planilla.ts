/**
 * Planilla de cajeros: asistencia y sueldo de una quincena.
 *
 * Puro a propósito (sin prisma), como `lib/impresion/armar.ts`: todo lo que
 * decide cuánto se le paga a alguien se prueba sin base de datos. Las lecturas
 * están en `lib/planilla-datos.ts`.
 *
 * La asistencia no se guarda en ningún lado: sale de las sesiones de caja.
 * Abrir caja es la entrada y cerrarla la salida. Un día laborable sin caja es
 * falta y abrir después de `horaEntrada + toleranciaMin` es tardanza. El admin
 * corrige un día con un `AsistenciaAjuste`, que manda sobre lo calculado.
 *
 * Todas las fechas son días calendario de Lima (UTC-5 todo el año, sin horario
 * de verano), como `YYYY-MM-DD`.
 */

export type TipoPago = "FIJO" | "POR_HORA" | "FIJO_COMISION";
export type TipoAjuste = "FALTA" | "TARDANZA" | "PRESENTE";
export type EstadoDia = "PRESENTE" | "TARDANZA" | "FALTA" | "DESCANSO" | "PENDIENTE";

export interface Contrato {
  tipoPago: TipoPago;
  sueldoQuincenal: number | null;
  tarifaHora: number | null;
  comisionPct: number | null;
  /** "HH:mm" en Lima. */
  horaEntrada: string;
  toleranciaMin: number;
  /** 0 = domingo … 6 = sábado. */
  diasLaborables: number[];
  descuentoTardanza: number;
}

export interface SesionCaja {
  openedAt: Date;
  closedAt: Date | null;
}

export interface Ajuste {
  tipo: TipoAjuste;
  /** Horas fijadas a mano; mandan sobre las de las sesiones. */
  horas?: number | null;
  nota: string | null;
}

export interface Quincena {
  desde: string;
  hasta: string;
}

export interface DiaAsistencia {
  fecha: string;
  laborable: boolean;
  estado: EstadoDia;
  /** Primera apertura de caja del día (ISO). */
  entrada: string | null;
  /** Último cierre del día (ISO); null si alguna sesión quedó abierta. */
  salida: string | null;
  horas: number;
  minutosTarde: number;
  /** Alguna sesión de un día ya pasado nunca se cerró: sus horas no se cuentan. */
  sinCierre: boolean;
  /**
   * Alguna sesión se cerró otro día (se olvidó cerrar la caja): sus horas no se
   * cuentan, porque serían todas las de la noche. El admin fija las reales.
   */
  cierreOtroDia: boolean;
  /** El estado lo puso el admin, no las sesiones. */
  ajustado: boolean;
  nota: string | null;
}

export interface Liquidacion {
  quincena: Quincena;
  dias: DiaAsistencia[];
  resumen: {
    diasLaborables: number;
    asistidos: number;
    faltas: number;
    tardanzas: number;
    horas: number;
  };
  pago: {
    tipoPago: TipoPago;
    base: number;
    /** Lo que vale un día de sueldo fijo: base / días laborables de la quincena. */
    valorDia: number;
    descuentoFaltas: number;
    descuentoTardanzas: number;
    ventas: number;
    comision: number;
    total: number;
  };
}

const MS_HORA = 3_600_000;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Día calendario de Lima de un instante. */
export function diaLima(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: "America/Lima" });
}

/** Minutos desde medianoche, en Lima. */
function minutosLima(d: Date): number {
  const [h, m] = d
    .toLocaleTimeString("en-GB", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hour12: false })
    .split(":")
    .map(Number);
  return (h % 24) * 60 + m;
}

function minutosDeHora(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** 0 = domingo, del día calendario (no depende de la zona del servidor). */
function diaSemana(fecha: string): number {
  return new Date(`${fecha}T12:00:00Z`).getUTCDay();
}

function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** La quincena que contiene `fecha`: del 1 al 15 o del 16 a fin de mes. */
export function quincenaDe(fecha: string): Quincena {
  const [y, m, d] = fecha.split("-").map(Number);
  const mm = String(m).padStart(2, "0");
  if (d <= 15) return { desde: `${y}-${mm}-01`, hasta: `${y}-${mm}-15` };
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { desde: `${y}-${mm}-16`, hasta: `${y}-${mm}-${ultimo}` };
}

/** La quincena anterior o siguiente (`paso` = -1 / +1). */
export function quincenaVecina(q: Quincena, paso: -1 | 1): Quincena {
  return quincenaDe(paso === 1 ? sumarDias(q.hasta, 1) : sumarDias(q.desde, -1));
}

export function diasDe(q: Quincena): string[] {
  const dias: string[] = [];
  for (let f = q.desde; f <= q.hasta; f = sumarDias(f, 1)) dias.push(f);
  return dias;
}

/**
 * Asistencia y pago de un cajero en una quincena.
 *
 * `hoy` separa lo que ya pasó de lo que no: un día futuro, u hoy sin caja
 * abierta todavía, queda PENDIENTE y no se descuenta.
 */
export function liquidar(args: {
  contrato: Contrato;
  quincena: Quincena;
  sesiones: SesionCaja[];
  ajustes: Map<string, Ajuste>;
  /** Total vendido en la quincena, para la comisión. */
  ventas: number;
  hoy: string;
  ahora: Date;
}): Liquidacion {
  const { contrato, quincena, sesiones, ajustes, ventas, hoy, ahora } = args;
  const limiteTarde = minutosDeHora(contrato.horaEntrada) + contrato.toleranciaMin;

  const porDia = new Map<string, SesionCaja[]>();
  for (const s of sesiones) {
    const f = diaLima(s.openedAt);
    const lista = porDia.get(f) ?? [];
    lista.push(s);
    porDia.set(f, lista);
  }

  const dias: DiaAsistencia[] = diasDe(quincena).map((fecha) => {
    const laborable = contrato.diasLaborables.includes(diaSemana(fecha));
    const delDia = (porDia.get(fecha) ?? []).sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime());
    const ajuste = ajustes.get(fecha);

    let horas = 0;
    let sinCierre = false;
    let cierreOtroDia = false;
    let salida: Date | null = null;
    for (const s of delDia) {
      // La sesión de hoy que sigue abierta cuenta hasta ahora; la de un día
      // pasado que nunca se cerró no se puede medir.
      const fin = s.closedAt ?? (fecha === hoy ? ahora : null);
      if (!fin) {
        sinCierre = true;
        continue;
      }
      if (s.closedAt && diaLima(s.closedAt) !== fecha) {
        cierreOtroDia = true;
        continue;
      }
      horas += Math.max(0, fin.getTime() - s.openedAt.getTime()) / MS_HORA;
      if (s.closedAt && (!salida || s.closedAt > salida)) salida = s.closedAt;
    }

    const entrada = delDia[0]?.openedAt ?? null;
    const minutosTardeCalc = entrada ? Math.max(0, minutosLima(entrada) - limiteTarde) : 0;

    let estado: EstadoDia;
    if (entrada) estado = minutosTardeCalc > 0 ? "TARDANZA" : "PRESENTE";
    else if (!laborable) estado = "DESCANSO";
    else if (fecha >= hoy) estado = "PENDIENTE";
    else estado = "FALTA";

    if (ajuste) estado = ajuste.tipo;
    if (ajuste?.horas != null) horas = ajuste.horas;
    // Una falta puesta a mano no paga horas aunque haya habido caja.
    if (estado === "FALTA") horas = 0;

    return {
      fecha,
      laborable,
      estado,
      entrada: entrada ? entrada.toISOString() : null,
      salida: salida && !sinCierre && !cierreOtroDia ? salida.toISOString() : null,
      horas: r2(horas),
      minutosTarde: estado === "TARDANZA" ? minutosTardeCalc : 0,
      // Con las horas fijadas a mano ya no hay nada que revisar.
      sinCierre: sinCierre && ajuste?.horas == null,
      cierreOtroDia: cierreOtroDia && ajuste?.horas == null,
      ajustado: !!ajuste,
      nota: ajuste?.nota ?? null,
    };
  });

  const diasLaborables = dias.filter((d) => d.laborable).length;
  const faltas = dias.filter((d) => d.estado === "FALTA").length;
  const tardanzas = dias.filter((d) => d.estado === "TARDANZA").length;
  const asistidos = dias.filter((d) => d.estado === "PRESENTE" || d.estado === "TARDANZA").length;
  const horas = r2(dias.reduce((s, d) => s + d.horas, 0));

  const fijo = contrato.tipoPago !== "POR_HORA";
  const base = fijo ? contrato.sueldoQuincenal ?? 0 : r2(horas * (contrato.tarifaHora ?? 0));
  const valorDia = fijo && diasLaborables > 0 ? r2(base / diasLaborables) : 0;
  // Por hora, faltar o llegar tarde ya se paga solo: son horas que no se trabajaron.
  const descuentoFaltas = fijo ? r2(faltas * valorDia) : 0;
  const descuentoTardanzas = fijo ? r2(tardanzas * contrato.descuentoTardanza) : 0;
  const comision = contrato.tipoPago === "FIJO_COMISION" ? r2((ventas * (contrato.comisionPct ?? 0)) / 100) : 0;
  const total = r2(Math.max(0, base - descuentoFaltas - descuentoTardanzas + comision));

  return {
    quincena,
    dias,
    resumen: { diasLaborables, asistidos, faltas, tardanzas, horas },
    pago: {
      tipoPago: contrato.tipoPago,
      base: r2(base),
      valorDia,
      descuentoFaltas,
      descuentoTardanzas,
      ventas: r2(ventas),
      comision,
      total,
    },
  };
}
