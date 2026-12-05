"use client";

import { Truck } from "lucide-react";
import { useCartStore } from "@/stores/cartStore";
import { EnvioCampos } from "@/components/envio/EnvioCampos";
import { BORRADOR_VACIO, type BorradorEnvio } from "@/lib/envio";

/**
 * La casilla «Es para envío» del carrito (portada de adamantio).
 *
 * Marcarla abre los datos de la etiqueta, prellenados con el cliente elegido.
 * Se piden antes de cobrar para que no se olviden; `POST /api/ventas` los
 * guarda en `sale_document_envios`, aparte del comprobante, que no los imprime.
 * Solo la ve el admin, como el resto de los envíos.
 */
export function EnvioCarrito() {
  const { envio, setEnvio, customer } = useCartStore();

  function alternar(activo: boolean) {
    if (!activo) {
      setEnvio(null);
      return;
    }
    const doc = customer?.docType;
    // "00000000" es el comodín de CLIENTE VARIOS, no un DNI.
    const numero = customer?.docNumber && !/^0+$/.test(customer.docNumber) ? customer.docNumber : "";
    const prellenado: BorradorEnvio = {
      ...BORRADOR_VACIO,
      nombre: customer?.name ?? "",
      tipoDocumento: doc === "RUC" || doc === "CE" ? doc : "DNI",
      numeroDocumento: numero,
      celular: customer?.phone ?? "",
    };
    setEnvio(prellenado);
  }

  return (
    <div>
      <label className="flex items-center gap-2 cursor-pointer select-none">
        <input
          type="checkbox"
          checked={envio !== null}
          onChange={(e) => alternar(e.target.checked)}
          className="accent-[var(--color-accent)] w-4 h-4"
        />
        <Truck size={14} className="text-accent" />
        <span className="text-[13px] text-ink">Es para envío</span>
      </label>
      {envio && (
        <div className="mt-3">
          <EnvioCampos valor={envio} onChange={setEnvio} />
        </div>
      )}
    </div>
  );
}
