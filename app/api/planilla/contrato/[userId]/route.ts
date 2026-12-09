import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const ContratoSchema = z
  .object({
    activo: z.boolean().default(true),
    tipoPago: z.enum(["FIJO", "POR_HORA", "FIJO_COMISION"]),
    sueldoQuincenal: z.number().min(0).nullable().default(null),
    tarifaHora: z.number().min(0).nullable().default(null),
    comisionPct: z.number().min(0).max(100).nullable().default(null),
    horaEntrada: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Hora de entrada inválida (HH:mm)"),
    toleranciaMin: z.number().int().min(0).max(240),
    diasLaborables: z.array(z.number().int().min(0).max(6)).min(1, "Elige al menos un día"),
    descuentoTardanza: z.number().min(0).default(0),
  })
  .refine((c) => c.tipoPago === "POR_HORA" || c.sueldoQuincenal != null, {
    message: "Falta el sueldo de la quincena",
  })
  .refine((c) => c.tipoPago !== "POR_HORA" || c.tarifaHora != null, { message: "Falta la tarifa por hora" })
  .refine((c) => c.tipoPago !== "FIJO_COMISION" || c.comisionPct != null, { message: "Falta el % de comisión" });

/** Crea o reemplaza el contrato de un cajero. */
export async function PUT(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Prohibido" }, { status: 403 });

  const { userId } = await params;
  const parsed = ContratoSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user || (user.role !== "CASHIER" && user.role !== "SUPERVISOR")) {
    return NextResponse.json({ error: "Solo los cajeros llevan planilla" }, { status: 404 });
  }

  const data = { ...parsed.data, diasLaborables: [...new Set(parsed.data.diasLaborables)].sort() };
  const contrato = await prisma.empleadoConfig.upsert({
    where: { userId },
    create: { userId, ...data },
    update: data,
  });
  return NextResponse.json({ contrato });
}
