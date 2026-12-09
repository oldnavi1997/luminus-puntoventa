import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { arbolConConteos } from "@/lib/categorias";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  // `arbol=1`: el árbol completo con conteos, para el filtro del inventario.
  // Sin él, las principales, como siempre (chips del POS y alta de producto).
  if (req.nextUrl.searchParams.get("arbol") === "1") {
    return NextResponse.json(await arbolConConteos());
  }

  const categories = await prisma.category.findMany({
    where: { parentId: null },
    select: { id: true, name: true },
    orderBy: { sortOrder: "asc" },
  });

  return NextResponse.json({ categories });
}
