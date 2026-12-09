import { prisma } from "@/lib/prisma";
import { Role } from "@/app/generated/prisma/client";
import { naceDeConversion } from "@/lib/conversion";
import { hoyEnLima } from "@/lib/busqueda-ventas";
import { liquidar, type Ajuste, type Contrato, type Liquidacion, type Quincena } from "@/lib/planilla";

/**
 * Lecturas de la planilla. El cálculo está en `lib/planilla.ts`, que no toca la base.
 */

export interface FilaPlanilla {
  userId: string;
  nombre: string;
  email: string;
  role: string;
  contrato: (Contrato & { activo: boolean }) | null;
  /** Null si no tiene contrato: sin sueldo no hay nada que liquidar. */
  liquidacion: Liquidacion | null;
  /** El pago ya registrado de esta quincena, si lo hay. */
  pago: { id: string; monto: number; pagadoAt: string; nota: string | null } | null;
}

const ESTADOS_VENTA = ["ACCEPTED", "PENDING", "PARTIAL"] as const;

/** Instante de inicio y fin de un rango de días de Lima. */
function instantes(q: Quincena) {
  return { gte: new Date(`${q.desde}T00:00:00-05:00`), lte: new Date(`${q.hasta}T23:59:59.999-05:00`) };
}

export function contratoDe(c: {
  tipoPago: Contrato["tipoPago"];
  sueldoQuincenal: unknown;
  tarifaHora: unknown;
  comisionPct: unknown;
  horaEntrada: string;
  toleranciaMin: number;
  diasLaborables: number[];
  descuentoTardanza: unknown;
  activo: boolean;
}): Contrato & { activo: boolean } {
  const num = (v: unknown) => (v == null ? null : Number(v));
  return {
    tipoPago: c.tipoPago,
    sueldoQuincenal: num(c.sueldoQuincenal),
    tarifaHora: num(c.tarifaHora),
    comisionPct: num(c.comisionPct),
    horaEntrada: c.horaEntrada,
    toleranciaMin: c.toleranciaMin,
    diasLaborables: c.diasLaborables,
    descuentoTardanza: Number(c.descuentoTardanza),
    activo: c.activo,
  };
}

/**
 * Planilla de una quincena: todos los cajeros (y supervisores), con o sin contrato.
 * El admin no entra: no marca asistencia ni cobra sueldo por el POS.
 */
export async function cargarPlanilla(q: Quincena): Promise<FilaPlanilla[]> {
  const rango = instantes(q);
  const usuarios = await prisma.user.findMany({
    where: { role: { in: [Role.CASHIER, Role.SUPERVISOR] } },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      empleadoConfig: true,
      posSessions: { where: { openedAt: rango }, select: { openedAt: true, closedAt: true } },
      ajustesAsistencia: {
        where: { fecha: { gte: new Date(`${q.desde}T00:00:00Z`), lte: new Date(`${q.hasta}T00:00:00Z`) } },
        select: { fecha: true, tipo: true, horas: true, nota: true },
      },
      pagosPlanilla: {
        where: { desde: new Date(`${q.desde}T00:00:00Z`) },
        select: { id: true, monto: true, pagadoAt: true, nota: true },
      },
      documents: {
        where: { createdAt: rango, status: { in: [...ESTADOS_VENTA] } },
        select: { total: true, notes: true },
      },
    },
    orderBy: { name: "asc" },
  });

  const hoy = hoyEnLima();
  const ahora = new Date();

  return usuarios.map((u) => {
    const contrato = u.empleadoConfig ? contratoDe(u.empleadoConfig) : null;
    // Una conversión no es una venta nueva: la nota de venta ya la contó.
    const ventas = u.documents
      .filter((d) => !naceDeConversion(d.notes))
      .reduce((s, d) => s + Number(d.total), 0);
    // `fecha` es DATE: Prisma la trae como medianoche UTC de ese día.
    const ajustes = new Map<string, Ajuste>(
      u.ajustesAsistencia.map((a) => [
        a.fecha.toISOString().slice(0, 10),
        { tipo: a.tipo, horas: a.horas == null ? null : Number(a.horas), nota: a.nota },
      ]),
    );
    const pago = u.pagosPlanilla[0];
    return {
      userId: u.id,
      nombre: u.name ?? u.email,
      email: u.email,
      role: u.role,
      contrato,
      liquidacion: contrato
        ? liquidar({ contrato, quincena: q, sesiones: u.posSessions, ajustes, ventas, hoy, ahora })
        : null,
      pago: pago
        ? { id: pago.id, monto: Number(pago.monto), pagadoAt: pago.pagadoAt.toISOString(), nota: pago.nota }
        : null,
    };
  });
}
