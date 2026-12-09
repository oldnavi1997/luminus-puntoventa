import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { cargarPlanilla } from "@/lib/planilla-datos";
import { quincenaDe } from "@/lib/planilla";
import { hoyEnLima } from "@/lib/busqueda-ventas";

const PagoSchema = z.object({
  userId: z.string(),
  /** Cualquier día de la quincena. */
  fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  nota: z.string().max(200).optional(),
});

/**
 * Registra el pago de una quincena. El monto lo calcula el servidor, no lo
 * manda el cliente, y se guarda con todo el detalle: así lo pagado no cambia
 * aunque después se corrija la asistencia o el contrato.
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Prohibido" }, { status: 403 });

  const parsed = PagoSchema.safeParse(await req.json());
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  const { userId, fecha, nota } = parsed.data;

  const q = quincenaDe(fecha);
  if (q.desde > hoyEnLima()) {
    return NextResponse.json({ error: "Esa quincena todavía no empieza" }, { status: 400 });
  }
  const fila = (await cargarPlanilla(q)).find((f) => f.userId === userId);
  if (!fila?.liquidacion) {
    return NextResponse.json({ error: "Ese cajero no tiene contrato" }, { status: 404 });
  }
  if (fila.pago) {
    return NextResponse.json({ error: "Esa quincena ya está pagada" }, { status: 409 });
  }

  const pago = await prisma.pagoPlanilla.create({
    data: {
      userId,
      desde: new Date(`${q.desde}T00:00:00Z`),
      hasta: new Date(`${q.hasta}T00:00:00Z`),
      monto: fila.liquidacion.pago.total,
      detalle: JSON.parse(JSON.stringify({ contrato: fila.contrato, ...fila.liquidacion })),
      nota: nota?.trim() || null,
      pagadoPorId: session.user.id,
    },
  });
  return NextResponse.json({ pago: { id: pago.id, monto: Number(pago.monto) } }, { status: 201 });
}
