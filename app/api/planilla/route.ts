import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { cargarPlanilla } from "@/lib/planilla-datos";
import { quincenaDe } from "@/lib/planilla";
import { hoyEnLima } from "@/lib/busqueda-ventas";

/** Planilla de una quincena. `?fecha=YYYY-MM-DD` elige la quincena que la contiene; sin ella, la actual. */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Prohibido" }, { status: 403 });

  const fecha = req.nextUrl.searchParams.get("fecha");
  const valida = fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : hoyEnLima();
  const quincena = quincenaDe(valida);
  const filas = await cargarPlanilla(quincena);
  return NextResponse.json({ quincena, hoy: hoyEnLima(), filas });
}
