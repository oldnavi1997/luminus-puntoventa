import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { z } from "zod";
import { calcularIGV } from "@/lib/sunat";
import { enqueueDocument } from "@/lib/queue";
import { emitirComprobante } from "@/lib/sunat/emitir";
import { cargarRepresentacion } from "@/lib/impresion/cargar";
import { getLensLabel } from "@/lib/lens-tree";
import { DocumentType, DocumentStatus, Role } from "@/app/generated/prisma/client";
import { reservarCorrelativo } from "@/lib/document-serie";
import { reindexarTrasResponder } from "@/lib/reindex-ecommerce";
import { descontarAccesorios } from "@/lib/accesorios-venta";
import { envioSchema, normalizarEnvio } from "@/lib/envio";
import { MAX_RESULTADOS, esBusqueda, rangoDelDia, whereBusquedaVentas } from "@/lib/busqueda-ventas";

// ─── GET: historial de ventas por fecha ──────────────────────────────────────

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const allHistory = req.nextUrl.searchParams.get("all") === "true" && session.user.role === "ADMIN";
  const date = req.nextUrl.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
  // Buscar manda sobre la fecha: quien busca no sabe de que dia es la venta.
  // Disponible tambien para cajeros, que necesitan hallar una venta vieja para
  // reimprimir un ticket o cobrar un saldo (borrarla sigue siendo de ADMIN).
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  const buscando = esBusqueda(q);

  const base = buscando
    ? whereBusquedaVentas(q)
    : allHistory
      ? {}
      : { createdAt: rangoDelDia(date) };

  // Quién vendió: las ventas de los cajeros (el efectivo de tienda) o las del
  // admin (sobre todo Yape y web). Va en el `where`, así las estadísticas de
  // arriba cuadran con la lista filtrada.
  const vendedor = req.nextUrl.searchParams.get("vendedor");
  const where =
    vendedor === "admin"
      ? { AND: [base, { cashier: { role: Role.ADMIN } }] }
      : vendedor === "cajeros"
        ? { AND: [base, { cashier: { role: { not: Role.ADMIN } } }] }
        : base;

  const docs = await prisma.saleDocument.findMany({
    where,
    orderBy: { createdAt: "desc" },
    ...(buscando ? { take: MAX_RESULTADOS } : {}),
    include: {
      cashier: { select: { name: true, role: true } },
      saldoCobradoPor: { select: { name: true } },
      order: { select: { documentNumber: true, shippingName: true, shippingCourier: true } },
      datosEnvio: { select: { courier: true } },
      items: {
        // La imagen es para el historial de la app: reconocer la montura de un
        // vistazo es mas rapido que leer "Keegan Black/5 en 1".
        include: { product: { select: { id: true, sku: true, images: true } } },
      },
    },
  });

  const serialized = docs.map((d) => ({
    id: d.id,
    fullNumber: d.fullNumber,
    type: d.type,
    status: d.status,
    paymentMethod: d.paymentMethod,
    subtotal: Number(d.subtotal),
    igv: Number(d.igv),
    total: Number(d.total),
    discount: Number(d.discount),
    buyerName: d.buyerName,
    buyerPhone: d.buyerPhone ?? null,
    buyerDocType: d.buyerDocType ?? null,
    buyerDocNumber: d.buyerDocNumber ?? null,
    buyerResolvedAt: d.buyerResolvedAt ? d.buyerResolvedAt.toISOString() : null,
    channel: d.channel,
    // Lo que el cliente escribio al comprar: el punto de retorno del boton "revertir".
    webOriginal: d.order
      ? { docNumber: d.order.documentNumber, name: d.order.shippingName }
      : null,
    // Courier de la etiqueta guardada o, en una venta web sin etiqueta, el del pedido.
    envio: d.datosEnvio
      ? { courier: d.datosEnvio.courier, guardado: true }
      : d.order?.shippingCourier
        ? { courier: d.order.shippingCourier.toUpperCase(), guardado: false }
        : null,
    montoAdelanto: d.montoAdelanto ? Number(d.montoAdelanto) : null,
    // Desglose del pago mixto (del adelanto, si la venta fue con adelanto) y del saldo.
    pagoMixto: desgloseMixto(d.paymentMethod, d.montoEfectivo, d.montoTarjeta, d.montoYape),
    saldoPagoMixto: desgloseMixto(d.saldoPaymentMethod, d.saldoMontoEfectivo, d.saldoMontoTarjeta, d.saldoMontoYape),
    location: d.location,
    notes: d.notes ?? null,
    prescription: d.prescription ?? null,
    createdAt: d.createdAt.toISOString(),
    cashier: { name: d.cashier.name, role: d.cashier.role },
    saldoCobradoPor:    d.saldoCobradoPor ? { name: d.saldoCobradoPor.name } : null,
    saldoCobradoEn:     d.saldoCobradoEn ? d.saldoCobradoEn.toISOString() : null,
    saldoPaymentMethod: d.saldoPaymentMethod ?? null,
    items: d.items.map((i) => ({
      description: i.description,
      quantity: i.quantity,
      unitPrice: Number(i.unitPrice),
      lineTotal: Number(i.lineTotal),
      productId: i.product.id,
      sku: i.product.sku ?? null,
      image: i.product.images[0] ?? null,
    })),
  }));

  // Agregadas en la base: con `take` las estadisticas ya no pueden salir del array.
  const agg = await prisma.saleDocument.aggregate({
    where,
    _sum: { total: true },
    _count: true,
  });
  const totalVentas = Number(agg._sum.total ?? 0);
  const countVentas = agg._count;
  const ticketPromedio = countVentas > 0 ? totalVentas / countVentas : 0;

  return NextResponse.json({
    docs: serialized,
    stats: { totalVentas, countVentas, ticketPromedio },
    // Cuantas hay de verdad, para poder avisar si la lista viene recortada.
    total: countVentas,
  });
}

// ─── POST: registrar venta ────────────────────────────────────────────────────

const ItemSchema = z.object({
  productId: z.string(),
  quantity: z.number().int().positive(),
  unitPrice: z.number().positive().optional(),
  lensType: z.string().optional(),
  lensSubType: z.string().optional(),
  lensVariant: z.string().optional(),
  lensPrice: z.number().optional(),
  lensPriceRange: z.string().optional(),
});

const VentaSchema = z.object({
  posSessionId: z.string(),
  items: z.array(ItemSchema).min(1),
  paymentMethod: z.enum(["EFECTIVO", "TARJETA", "YAPE", "MIXTO"]),
  paymentSplit: z.object({
    efectivo: z.number().min(0).default(0),
    tarjeta:  z.number().min(0).default(0),
    yape:     z.number().min(0).default(0),
  }).optional(),
  montoRecibido: z.number().optional(),
  discount: z.number().min(0).max(100).default(0),
  docType: z.enum(["BOLETA", "FACTURA", "NOTA_VENTA"]).default("NOTA_VENTA"),
  stockSource: z.enum(["TIENDA", "ALMACEN"]).default("TIENDA"),
  esAdelanto: z.boolean().default(false),
  montoAdelanto: z.number().positive().optional(),
  buyer: z.object({
    docType: z.string().default("DNI"),
    docNumber: z.string().default("00000000"),
    name: z.string().default("CLIENTE VARIOS"),
    address: z.string().nullish(),
    email: z.string().nullish(),
    customerId: z.string().nullish(),
  }).optional(),
  /** Etiqueta del paquete, si la venta es para envío (casilla del carrito). Solo ADMIN. */
  envio: envioSchema.optional(),
});

/**
 * La representación impresa de la venta recién creada.
 *
 * Nunca lanza: si falla, el ticket la pedirá por su cuenta. Una venta
 * cobrada no puede fallar porque no se pudo preparar un papel.
 */
async function representacionONada(documentId: string) {
  try {
    return await cargarRepresentacion(documentId);
  } catch (err) {
    console.error("[ventas] no se pudo preparar la impresión:", err);
    return null;
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const body = await req.json();
  const parsed = VentaSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
  }

  const data = parsed.data;
  const isNotaVenta = data.docType === "NOTA_VENTA";
  const esAdelanto = data.esAdelanto && isNotaVenta;

  // Validar que la sesión exista, esté abierta y pertenezca al usuario
  const sess = await prisma.posSession.findUnique({
    where: { id: data.posSessionId },
    select: { userId: true, status: true },
  });
  if (!sess || sess.status !== "OPEN") {
    return NextResponse.json({ error: "La sesión de caja no está abierta" }, { status: 422 });
  }
  if (sess.userId !== session.user.id) {
    return NextResponse.json({ error: "La sesión de caja no pertenece a este usuario" }, { status: 403 });
  }

  // Los envíos son del admin, como en el historial (`/api/ventas/[id]/envio`).
  if (data.envio && session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Solo un administrador puede registrar envíos" }, { status: 403 });
  }

  // Solo ADMIN puede descontar del almacén
  const stockSource = session.user.role === "ADMIN" ? data.stockSource : "TIENDA";

  try {
    const result = await prisma.$transaction(async (tx) => {
      // 1. Verificar y decrementar stock
      const productIds = data.items.map((i) => i.productId);
      const products = await tx.product.findMany({
        where: { id: { in: productIds }, active: true },
      });

      for (const item of data.items) {
        const product = products.find((p) => p.id === item.productId);
        if (!product) throw new Error(`Producto ${item.productId} no encontrado`);
        if (product.trackInventory) {
          if (stockSource === "ALMACEN") {
            if (product.stockAlmacen < item.quantity) {
              throw new Error(`Stock insuficiente en almacén para "${product.name}" (disponible: ${product.stockAlmacen})`);
            }
            await tx.product.update({
              where: { id: item.productId },
              data: {
                stockAlmacen: { decrement: item.quantity },
                stock:        { decrement: item.quantity },
              },
            });
          } else {
            if (product.stockTienda < item.quantity) {
              throw new Error(`Stock insuficiente en tienda para "${product.name}" (disponible: ${product.stockTienda})`);
            }
            await tx.product.update({
              where: { id: item.productId },
              data: {
                stockTienda: { decrement: item.quantity },
                stock:       { decrement: item.quantity },
              },
            });
          }
        }
      }

      // 2. Calcular totales
      let subtotalBruto = 0;
      const itemsData = data.items.map((item) => {
        const product = products.find((p) => p.id === item.productId)!;
        const unitPrice = item.unitPrice != null
          ? item.unitPrice
          : Number(product.storePrice ?? product.price);
        const lensPrice = item.lensPrice ?? 0;
        const lineTotal = (unitPrice + lensPrice) * item.quantity;
        subtotalBruto += lineTotal;

        const lensLabel = item.lensType
          ? getLensLabel(item.lensType, item.lensSubType, item.lensVariant)
          : null;

        const description = lensLabel
          ? `${product.name} · ${lensLabel}`
          : product.name;

        return { item, product, unitPrice, lensPrice, lineTotal, description };
      });

      const discountAmt = Math.round((subtotalBruto * data.discount) / 100 * 100) / 100;
      const totalConIGV = Math.round((subtotalBruto - discountAmt) * 100) / 100;
      const { baseImponible, igv } = calcularIGV(totalConIGV);
      const montoParaSesion = esAdelanto ? (data.montoAdelanto ?? 0) : totalConIGV;
      const cambio = data.montoRecibido ? Math.max(0, data.montoRecibido - totalConIGV) : null;

      // 3. Reservar correlativo de la serie activa
      const docTypeEnum = data.docType === "FACTURA"
        ? DocumentType.FACTURA
        : data.docType === "NOTA_VENTA"
          ? DocumentType.NOTA_VENTA
          : DocumentType.BOLETA;
      const { serie, correlativo: nextNum, fullNumber } = await reservarCorrelativo(
        tx,
        docTypeEnum,
      );

      // 4. Crear SaleDocument
      const buyer = data.buyer ?? { docType: "DNI", docNumber: "00000000", name: "CLIENTE VARIOS" };

      const document = await tx.saleDocument.create({
        data: {
          type: docTypeEnum,
          serie,
          correlativo: nextNum,
          fullNumber,
          posSessionId: data.posSessionId,
          cashierId: session.user.id,
          customerId: buyer.customerId ?? null,
          buyerDocType: buyer.docType,
          buyerDocNumber: buyer.docNumber,
          buyerName: buyer.name,
          buyerAddress: buyer.address ?? null,
          subtotal: baseImponible,
          igv,
          total: totalConIGV,
          discount: discountAmt,
          paymentMethod: data.paymentMethod,
          montoRecibido: esAdelanto ? (data.montoAdelanto ?? null) : (data.montoRecibido ?? null),
          cambio: esAdelanto ? null : cambio,
          montoAdelanto: esAdelanto ? (data.montoAdelanto ?? null) : null,
          montoEfectivo: data.paymentMethod === "MIXTO" ? (data.paymentSplit?.efectivo || null) : null,
          montoTarjeta:  data.paymentMethod === "MIXTO" ? (data.paymentSplit?.tarjeta  || null) : null,
          montoYape:     data.paymentMethod === "MIXTO" ? (data.paymentSplit?.yape     || null) : null,
          location: stockSource,
          status: esAdelanto ? DocumentStatus.PARTIAL : (isNotaVenta ? DocumentStatus.ACCEPTED : DocumentStatus.DRAFT),
          // La etiqueta va en su propia tabla: el comprobante no la lee.
          ...(data.envio && { datosEnvio: { create: normalizarEnvio(data.envio) } }),
          items: {
            create: itemsData.map(({ item, product, unitPrice, lensPrice, lineTotal, description }) => {
              const lineIgv = calcularIGV(lineTotal);
              return {
                productId: item.productId,
                description,
                quantity: item.quantity,
                unitPrice: (unitPrice + lensPrice) / 1.18,
                igvAmount: lineIgv.igv * item.quantity,
                lineTotal,
                lensType: item.lensType ?? null,
                lensSubType: item.lensSubType ?? null,
                lensVariant: item.lensVariant ?? null,
                lensPrice: lensPrice > 0 ? lensPrice : null,
              };
            }),
          },
        },
        include: { items: { include: { product: true } } },
      });

      // 5. Actualizar totales de sesión
      const sessionUpdate: Record<string, unknown> = {
        totalVentas: { increment: montoParaSesion },
        countVentas: { increment: 1 },
      };
      if (data.paymentMethod === "MIXTO" && data.paymentSplit) {
        const split = data.paymentSplit;
        if (split.efectivo > 0) sessionUpdate.totalEfectivo = { increment: split.efectivo };
        if (split.tarjeta  > 0) sessionUpdate.totalTarjeta  = { increment: split.tarjeta  };
        if (split.yape     > 0) sessionUpdate.totalYape     = { increment: split.yape     };
      } else {
        if (data.paymentMethod === "EFECTIVO") sessionUpdate.totalEfectivo = { increment: montoParaSesion };
        if (data.paymentMethod === "TARJETA")  sessionUpdate.totalTarjeta  = { increment: montoParaSesion };
        if (data.paymentMethod === "YAPE")     sessionUpdate.totalYape     = { increment: montoParaSesion };
      }

      await tx.posSession.update({
        where: { id: data.posSessionId },
        data: sessionUpdate,
      });

      // 6. Estuche y líquido que se lleva el cliente. Fuera del comprobante,
      // dentro del stock: ver `lib/accesorios-venta.ts`.
      const accesorios = await descontarAccesorios(tx, {
        saleDocumentId: document.id,
        fullNumber: document.fullNumber,
        ubicacion: stockSource,
        userId: session.user.id,
        items: data.items.map((item) => ({
          quantity: item.quantity,
          product: products.find((p) => p.id === item.productId)!,
        })),
      });

      return { document, buyer, accesorios };
    });

    const doc = result.document;
    const avisosAccesorios = result.accesorios.avisos;

    // El stock ya bajó en la base. El buscador de la web no la lee, así que hay
    // que avisarle o seguirá ofreciendo unidades que ya no están.
    await reindexarTrasResponder([
      ...data.items.map((i) => i.productId),
      ...result.accesorios.productIds,
    ]);

    // Para Nota de Venta: no enviar a SUNAT
    if (isNotaVenta) {
      return NextResponse.json({
        id: doc.id,
        fullNumber: doc.fullNumber,
        total: Number(doc.total),
        cambio: Number(doc.cambio ?? 0),
        montoAdelanto: doc.montoAdelanto ? Number(doc.montoAdelanto) : null,
        status: esAdelanto ? "PARTIAL" : "ACCEPTED",
        avisosAccesorios,
        // Lo que hace falta para imprimir, ya armado: así el ticket sale sin
        // esperar otra petición, que es cuando el cajero tiene a alguien delante.
        impresion: await representacionONada(doc.id),
      });
    }

    // Para BOLETA/FACTURA: emitir contra SUNAT, fuera de la transacción.
    //
    // La emisión no puede tumbar la venta: el stock ya se descontó y el
    // correlativo ya se asignó. Por eso `emitirComprobante` devuelve el
    // resultado en vez de lanzar, y el cajero se entera por el estado.
    const emision = await emitirComprobante(doc.id);

    // Sólo se encola lo transitorio. Un rechazo del validador o un dato
    // incompleto se reintentarían igual de mal: esos hay que corregirlos.
    if (emision.reintentable) await enqueueDocument(doc.id);

    return NextResponse.json({
      id: doc.id,
      fullNumber: doc.fullNumber,
      total: Number(doc.total),
      cambio: Number(doc.cambio ?? 0),
      status: emision.estadoDocumento,
      avisosAccesorios,
      impresion: await representacionONada(doc.id),
      sunat: {
        aceptado: emision.aceptado,
        codigo: emision.codigo,
        mensaje: emision.mensaje,
        observaciones: emision.observaciones,
      },
    });

  } catch (err) {
    const message = err instanceof Error ? err.message : "Error al procesar la venta";
    return NextResponse.json({ error: message }, { status: 422 });
  }
}

type MontoDb = { toString(): string } | null;

/** Montos por método de un pago MIXTO; null si no es mixto o no se guardó el desglose. */
function desgloseMixto(metodo: string | null, efectivo: MontoDb, tarjeta: MontoDb, yape: MontoDb) {
  if (metodo !== "MIXTO") return null;
  const n = (v: MontoDb) => (v == null ? 0 : Number(v));
  const desglose = { efectivo: n(efectivo), tarjeta: n(tarjeta), yape: n(yape) };
  return desglose.efectivo + desglose.tarjeta + desglose.yape > 0 ? desglose : null;
}
