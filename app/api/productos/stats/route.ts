import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { esStockBajo, stockTotal } from "@/lib/stock-minimo";
import { leerStockMinimoGeneral } from "@/lib/stock-minimo-config";

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const [products, inactiveCount, stockMinimoGeneral] = await Promise.all([
    prisma.product.findMany({
      where: { active: true },
      select: { price: true, stockTienda: true, stockAlmacen: true, stockMinimo: true, trackInventory: true },
    }),
    // Lo desactivado no cuenta para el valor del inventario, pero saber cuántos
    // hay explica por qué el POS lista menos productos que el panel de la web.
    prisma.product.count({ where: { active: false } }),
    leerStockMinimoGeneral(),
  ]);

  const total = products.length;
  // Lunas y servicios no llevan inventario: ni suman unidades ni se agotan.
  const conInventario = products.filter((p) => p.trackInventory);
  const totalUnits = conInventario.reduce((s, p) => s + stockTotal(p), 0);
  const totalValue = conInventario.reduce((s, p) => s + Number(p.price) * stockTotal(p), 0);
  const lowCount = conInventario.filter((p) => esStockBajo(p, stockMinimoGeneral)).length;
  const outCount = conInventario.filter((p) => stockTotal(p) === 0).length;

  return NextResponse.json({ total, totalUnits, totalValue, lowCount, outCount, inactiveCount, stockMinimoGeneral });
}
