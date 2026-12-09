import { describe, expect, it } from "vitest";
import { liquidar, quincenaDe, quincenaVecina, type Contrato, type SesionCaja } from "@/lib/planilla";

const contrato: Contrato = {
  tipoPago: "FIJO",
  sueldoQuincenal: 600,
  tarifaHora: null,
  comisionPct: null,
  horaEntrada: "09:00",
  toleranciaMin: 10,
  diasLaborables: [1, 2, 3, 4, 5, 6],
  descuentoTardanza: 5,
};

/** Instante en Lima. */
const lima = (f: string, hhmm: string) => new Date(`${f}T${hhmm}:00-05:00`);
const ses = (f: string, desde: string, hasta: string | null): SesionCaja => ({
  openedAt: lima(f, desde),
  closedAt: hasta ? lima(f, hasta) : null,
});

// Diciembre 2026: el 1 es martes; 1–15 tiene 13 días laborables (lun–sáb).
const q = { desde: "2026-12-01", hasta: "2026-12-15" };
const base = { quincena: q, ajustes: new Map(), ventas: 0, hoy: "2026-12-16", ahora: lima("2026-12-16", "12:00") };
const todosLosDias = (d: string[]) => d.map((f) => ses(f, "08:55", "18:00"));
const laborables = ["01", "02", "03", "04", "05", "07", "08", "09", "10", "11", "12", "14", "15"].map((d) => `2026-12-${d}`);

describe("quincenas", () => {
  it("parte el mes en 1–15 y 16–fin", () => {
    expect(quincenaDe("2026-12-08")).toEqual({ desde: "2026-12-01", hasta: "2026-12-15" });
    expect(quincenaDe("2026-02-20")).toEqual({ desde: "2026-02-16", hasta: "2026-02-28" });
    expect(quincenaVecina({ desde: "2026-01-01", hasta: "2026-01-15" }, -1)).toEqual({ desde: "2025-12-16", hasta: "2025-12-31" });
  });
});

describe("liquidar", () => {
  it("quincena completa a tiempo paga el sueldo entero", () => {
    const l = liquidar({ ...base, contrato, sesiones: todosLosDias(laborables) });
    expect(l.resumen).toMatchObject({ diasLaborables: 13, asistidos: 13, faltas: 0, tardanzas: 0 });
    expect(l.pago.total).toBe(600);
  });

  it("un día laborable sin caja es falta y descuenta el día", () => {
    const l = liquidar({ ...base, contrato, sesiones: todosLosDias(laborables.slice(1)) });
    expect(l.dias[0].estado).toBe("FALTA");
    expect(l.pago.valorDia).toBe(46.15);
    expect(l.pago.total).toBe(553.85);
  });

  it("abrir pasada la tolerancia es tardanza", () => {
    const sesiones = [ses("2026-12-01", "09:25", "18:00"), ...todosLosDias(laborables.slice(1))];
    const l = liquidar({ ...base, contrato, sesiones });
    expect(l.dias[0]).toMatchObject({ estado: "TARDANZA", minutosTarde: 15 });
    expect(l.pago.total).toBe(595);
  });

  it("el ajuste del admin manda: justifica la falta", () => {
    const ajustes = new Map([["2026-12-01", { tipo: "PRESENTE" as const, nota: "Médico" }]]);
    const l = liquidar({ ...base, contrato, ajustes, sesiones: todosLosDias(laborables.slice(1)) });
    expect(l.dias[0]).toMatchObject({ estado: "PRESENTE", ajustado: true, nota: "Médico" });
    expect(l.pago.total).toBe(600);
  });

  it("domingo sin caja es descanso; lo que no pasó todavía queda pendiente", () => {
    const l = liquidar({ ...base, contrato, sesiones: [], hoy: "2026-12-10", ahora: lima("2026-12-10", "08:00") });
    expect(l.dias.find((d) => d.fecha === "2026-12-06")?.estado).toBe("DESCANSO");
    expect(l.dias.find((d) => d.fecha === "2026-12-10")?.estado).toBe("PENDIENTE");
    expect(l.dias.find((d) => d.fecha === "2026-12-09")?.estado).toBe("FALTA");
  });

  it("por hora paga las horas con caja abierta y no descuenta aparte", () => {
    const c: Contrato = { ...contrato, tipoPago: "POR_HORA", sueldoQuincenal: null, tarifaHora: 10 };
    const sesiones = [ses("2026-12-01", "09:30", "13:30"), ses("2026-12-02", "09:00", "17:00")];
    const l = liquidar({ ...base, contrato: c, sesiones });
    expect(l.resumen.horas).toBe(12);
    expect(l.pago).toMatchObject({ base: 120, descuentoFaltas: 0, descuentoTardanzas: 0, total: 120 });
  });

  it("una sesión de un día pasado sin cerrar no suma horas y se marca", () => {
    const c: Contrato = { ...contrato, tipoPago: "POR_HORA", tarifaHora: 10 };
    const l = liquidar({ ...base, contrato: c, sesiones: [ses("2026-12-01", "09:00", null)] });
    expect(l.dias[0]).toMatchObject({ estado: "PRESENTE", horas: 0, sinCierre: true });
  });

  it("una sesión que se cierra al día siguiente no suma horas; las fijadas a mano sí", () => {
    const c: Contrato = { ...contrato, tipoPago: "POR_HORA", tarifaHora: 10 };
    const olvido: SesionCaja = { openedAt: lima("2026-12-01", "09:00"), closedAt: lima("2026-12-02", "14:00") };
    const sin = liquidar({ ...base, contrato: c, sesiones: [olvido] });
    expect(sin.dias[0]).toMatchObject({ estado: "PRESENTE", horas: 0, cierreOtroDia: true, salida: null });

    const ajustes = new Map([["2026-12-01", { tipo: "PRESENTE" as const, horas: 4, nota: null }]]);
    const con = liquidar({ ...base, contrato: c, ajustes, sesiones: [olvido] });
    expect(con.dias[0]).toMatchObject({ horas: 4, cierreOtroDia: false, ajustado: true });
    expect(con.pago.total).toBe(40);
  });

  it("fijo + comisión suma el porcentaje de lo vendido", () => {
    const c: Contrato = { ...contrato, tipoPago: "FIJO_COMISION", comisionPct: 2 };
    const l = liquidar({ ...base, contrato: c, ventas: 5000, sesiones: todosLosDias(laborables) });
    expect(l.pago).toMatchObject({ comision: 100, total: 700 });
  });
});
