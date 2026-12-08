import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { diasValidos, getInsights } from "@/lib/insights";

/**
 * Insights de ventas para la web (`/insights`) y la app. Solo ADMIN, como el
 * Dashboard: muestra facturación y lo que vende cada cajero.
 */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  if (session.user.role !== "ADMIN") return NextResponse.json({ error: "Prohibido" }, { status: 403 });

  const dias = diasValidos(req.nextUrl.searchParams.get("dias"));
  return NextResponse.json(await getInsights(dias));
}
