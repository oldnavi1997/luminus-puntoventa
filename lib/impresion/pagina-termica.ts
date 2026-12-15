/**
 * La página de impresión de la térmica, para el ticket y la etiqueta de envío.
 *
 * Los dos salen por la misma impresora y el mismo rollo, pero miden distinto:
 * el ticket es largo y la etiqueta cabe en unos 3". Si el tamaño de papel lo
 * elige la persona en el diálogo de Chrome, hay que cambiarlo cada vez que se
 * pasa de uno a otro, y se olvida: con el del ticket, la etiqueta sale con
 * papel de sobra.
 *
 * Así que cada impresión declara su propia página: el ancho del rollo y el
 * alto de lo que de verdad se imprime, medido en el iframe de impresión justo
 * antes de llamar a `print()`. Se mide ahí, y no en pantalla, porque la
 * etiqueta se renderiza dentro de un `display:none` y ahí no tiene alto.
 *
 * Ojo: `size` sólo admite longitudes o palabras clave. `72mm auto`, que es lo
 * que hubo durante meses, es inválido y Chrome descartaba la regla entera; por
 * eso el papel lo decidía siempre el diálogo.
 *
 * Client-safe: nada de Prisma ni de Node, se importa desde componentes.
 */

/** El rollo mide 80 mm… */
export const PAPEL_MM = 80;
/** …y la cabeza imprime 72 mm útiles (576 dots), 4 mm por lado. */
export const ANCHO_UTIL_MM = 72;

/**
 * Lo que va fijo en `pageStyle`. El `size` lo añade `imprimirAjustado`.
 *
 * El body mide el papel entero y el contenido (72 mm, `margin: 0 auto`) va
 * centrado: con una página de 72 mm el driver la apoyaba contra el borde
 * izquierdo del rollo. Los `!important` anulan `html, body { height:100%;
 * overflow:hidden }` de `app/globals.css`, que react-to-print copia al iframe
 * y que recortaría lo que pase del alto del viewport.
 */
export const ESTILO_PAGINA_TERMICA = `
  @page { margin: 0; }
  html, body {
    width: ${PAPEL_MM}mm;
    margin: 0;
    padding: 0;
    height: auto !important;
    overflow: visible !important;
  }
`;

/** Un poco de cola para que el corte no muerda la última línea. */
const COLA_MM = 4;

/**
 * Alto de la página, en mm, para un contenido de `px` píxeles CSS.
 *
 * Nunca menos que el ancho del papel. Una página más ancha que alta (la
 * etiqueta mide ~60 mm) es apaisada para Chrome, que la gira 90° sobre el
 * rollo: sale de costado y gasta más papel, no menos. Cuadrada o más alta, va
 * derecha — por eso a mano funcionaba con 3"×3".
 */
export function altoPaginaMm(px: number): number {
  return Math.max(Math.ceil((px * 25.4) / 96) + COLA_MM, PAPEL_MM);
}

/**
 * El `print` de react-to-print: mide el contenido ya clonado en el iframe,
 * declara la página a su medida y abre el diálogo.
 */
export async function imprimirAjustado(iframe: HTMLIFrameElement): Promise<void> {
  const doc = iframe.contentDocument;
  const win = iframe.contentWindow;
  if (!doc || !win) throw new Error("El iframe de impresión no cargó");

  // El alto del body, no su `scrollHeight`: en modo quirks éste devuelve el
  // del viewport y la etiqueta saldría con medio metro de papel.
  const alto = altoPaginaMm(doc.body.getBoundingClientRect().height);
  const estilo = doc.createElement("style");
  estilo.textContent = `@page { size: ${PAPEL_MM}mm ${alto}mm; margin: 0; }`;
  doc.head.appendChild(estilo);

  win.focus();
  win.print();
}
