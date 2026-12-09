import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

/** Anula un pago registrado por error: la quincena vuelve a quedar abierta. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Prohibido" }, { status: 403 });

  const { id } = await params;
  const borrado = await prisma.pagoPlanilla.deleteMany({ where: { id } });
  if (borrado.count === 0) return NextResponse.json({ error: "Pago no encontrado" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
