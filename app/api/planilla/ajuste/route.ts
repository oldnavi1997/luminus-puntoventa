import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const AjusteSchema = z.object({
  userId: z.string(),
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** null = quitar la corrección y volver a lo que dicen las sesiones de caja. */
  tipo: z.enum(["FALTA", "TARDANZA", "PRESENTE"]).nullable(),
  /** Horas trabajadas fijadas a mano; null = las que digan las sesiones. */
  horas: z.number().min(0).max(24).nullable().optional(),
  nota: z.string().max(200).optional(),
});

/**
 * Corrige un día de asistencia. No se puede tocar una quincena ya pagada: el
 * pago congeló el cálculo y cambiar el día dejaría el registro diciendo otra cosa.
 */
export async function PUT(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Prohibido" }, { status: 403 });

  const parsed = AjusteSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { userId, fecha, tipo, nota } = parsed.data;
  const horas = parsed.data.horas ?? null;
  const dia = new Date(`${fecha}T00:00:00Z`);

  const pagada = await prisma.pagoPlanilla.findFirst({
    where: { userId, desde: { lte: dia }, hasta: { gte: dia } },
    select: { id: true },
  });
  if (pagada) {
    return NextResponse.json({ error: "Esa quincena ya está pagada. Anula el pago para corregirla." }, { status: 409 });
  }

  if (tipo === null) {
    await prisma.asistenciaAjuste.deleteMany({ where: { userId, fecha: dia } });
    return NextResponse.json({ ok: true });
  }

  const ajuste = await prisma.asistenciaAjuste.upsert({
    where: { userId_fecha: { userId, fecha: dia } },
    create: { userId, fecha: dia, tipo, horas, nota: nota?.trim() || null, creadoPorId: session.user.id },
    update: { tipo, horas, nota: nota?.trim() || null, creadoPorId: session.user.id },
  });
  return NextResponse.json({ ajuste });
}
