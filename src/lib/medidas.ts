/**
 * Medir sobre la esfera: áreas, longitudes y el reparto por zonas.
 *
 * Todas las capas viven en grados (EPSG:4326), así que no se puede medir con
 * geometría plana: un grado de longitud en Riobamba son 111 km y un grado de
 * latitud también, pero en Quito ya no, y en el Ecuador entero la diferencia
 * se nota. Aquí se mide sobre el elipsoide aproximado como esfera, que para
 * superficies de barrio o de cantón deja un error muy por debajo del que
 * traen los propios datos.
 *
 * La alternativa sería proyectar a UTM 17S y medir en el plano. Da casi lo
 * mismo, obliga a arrastrar la zona por todas partes y se rompe en cuanto
 * alguien cargue una capa de otra provincia.
 */
import {
  cajaDe,
  enCaja,
  enPoligono,
  poligonosDe,
  type Anillo,
  type Caja,
} from "./geo";

/*
 * WGS84. Medir sobre una esfera de radio medio es la salida fácil y aquí no
 * sirve: en Riobamba, a dos grados del ecuador, la esfera se come un 0,45 % en
 * las superficies y un 0,22 % en las longitudes, siempre en la misma
 * dirección. Sobre diez mil hectáreas eso son cuarenta y cinco hectáreas de
 * más, y un error que no se cancela no se puede dejar en una cifra que va a un
 * informe. Las dos funciones de abajo están comprobadas contra pyproj y
 * coinciden hasta la cuarta cifra decimal del porcentaje.
 */
const SEMIEJE_M = 6378137;
const APLANAMIENTO = 1 / 298.257223563;
const E2 = APLANAMIENTO * (2 - APLANAMIENTO);
const E = Math.sqrt(E2);

const rad = (g: number) => (g * Math.PI) / 180;

/**
 * Latitud autálica: la que hay que usar para medir superficie sobre la esfera.
 *
 * Reparte la latitud de modo que a cada trozo de esfera le toque la superficie
 * que de verdad tiene el elipsoide. Con ella, la fórmula esférica de siempre
 * deja de ser una aproximación y pasa a dar el área elipsoidal.
 */
function q(phi: number): number {
  const s = Math.sin(phi);
  return (
    (1 - E2) *
    (s / (1 - E2 * s * s) - (1 / (2 * E)) * Math.log((1 - E * s) / (1 + E * s)))
  );
}

const QP = q(Math.PI / 2);
/** Radio de la esfera que tiene la misma superficie que el elipsoide. */
const RADIO_AUTALICO = SEMIEJE_M * Math.sqrt(QP / 2);

const senoAutalico = (latGrados: number) =>
  Math.max(-1, Math.min(1, q(rad(latGrados)) / QP));

/**
 * Superficie de un anillo, con signo.
 *
 * El signo dice en qué sentido está dibujado, y eso es justo lo que permite
 * restar los agujeros sin tener que comprobar cuál está dentro de cuál.
 */
function areaAnillo(anillo: Anillo): number {
  const n = anillo.length;
  if (n < 4) return 0;
  let total = 0;
  for (let i = 0; i < n - 1; i++) {
    const [lon1, lat1] = anillo[i];
    const [lon2, lat2] = anillo[i + 1];
    total += rad(lon2 - lon1) * (2 + senoAutalico(lat1) + senoAutalico(lat2));
  }
  return (total * RADIO_AUTALICO * RADIO_AUTALICO) / 2;
}

/**
 * Distancia entre dos puntos cercanos, sobre el elipsoide.
 *
 * Se mide con los radios de curvatura del lugar —uno para el norte-sur y otro
 * para el este-oeste— en vez de con un radio único. Para tramos de calle, que
 * es lo que se mide aquí, da lo mismo que la geodésica completa y cuesta una
 * raíz cuadrada.
 *
 * La `distanciaM` de `geo.ts` se queda donde está: viene del visor y la usa la
 * vecindad de Getis-Ord, donde un cuarto de punto porcentual sobre el ancho de
 * la banda no cambia nada. Aquí sí cambia, porque esto va a un informe.
 */
export function distanciaGeo(
  lon1: number,
  lat1: number,
  lon2: number,
  lat2: number,
): number {
  const phim = rad((lat1 + lat2) / 2);
  const s = Math.sin(phim);
  const w = 1 - E2 * s * s;
  const meridiano = (SEMIEJE_M * (1 - E2)) / Math.pow(w, 1.5);
  const vertical = SEMIEJE_M / Math.sqrt(w);
  const dy = meridiano * rad(lat2 - lat1);
  const dx = vertical * Math.cos(phim) * rad(lon2 - lon1);
  return Math.hypot(dx, dy);
}

/** Metros cuadrados de una geometría; lo que no sea polígono mide cero. */
export function areaM2(g: GeoJSON.Geometry | null | undefined): number {
  if (!g) return 0;
  let total = 0;
  for (const poligono of poligonosDe(g)) {
    // El primero es el contorno y los demás son huecos: patios interiores,
    // islas de otro uso, una laguna dentro del predio.
    total += Math.abs(areaAnillo(poligono[0] ?? []));
    for (const hueco of poligono.slice(1)) total -= Math.abs(areaAnillo(hueco));
  }
  return Math.max(0, total);
}

export const areaHa = (g: GeoJSON.Geometry | null | undefined) =>
  areaM2(g) / 10000;

/** Todas las sartas de puntos de una geometría lineal. */
function sartas(g: GeoJSON.Geometry): Anillo[] {
  if (g.type === "LineString") return [g.coordinates as Anillo];
  if (g.type === "MultiLineString") return g.coordinates as Anillo[];
  return [];
}

/** Metros de una geometría lineal; lo que no sea línea mide cero. */
export function longitudM(g: GeoJSON.Geometry | null | undefined): number {
  if (!g) return 0;
  let total = 0;
  for (const sarta of sartas(g)) {
    for (let i = 0; i < sarta.length - 1; i++) {
      total += distanciaGeo(
        sarta[i][0],
        sarta[i][1],
        sarta[i + 1][0],
        sarta[i + 1][1],
      );
    }
  }
  return total;
}

/** Una zona preparada para que preguntarle «¿cae esto dentro?» salga barato. */
export interface Zona {
  indice: number;
  poligonos: Anillo[][];
  caja: Caja;
  props: Record<string, unknown>;
  geo: GeoJSON.Feature;
  areaM2: number;
}

/**
 * Prepara las zonas de una capa de polígonos.
 *
 * La caja envolvente de cada zona se calcula una sola vez. Con dieciocho
 * plataformas da igual, pero con los barrios o con el catastro la diferencia
 * entre descartar por caja y entrar al polígono es de minutos a segundos.
 */
export function prepararZonas(geo: GeoJSON.FeatureCollection): Zona[] {
  const zonas: Zona[] = [];
  geo.features.forEach((f, indice) => {
    if (!f.geometry) return;
    const poligonos = poligonosDe(f.geometry);
    if (poligonos.length === 0) return;
    zonas.push({
      indice,
      poligonos,
      caja: cajaDe(poligonos.flat()),
      props: (f.properties ?? {}) as Record<string, unknown>,
      geo: f,
      areaM2: areaM2(f.geometry),
    });
  });
  return zonas;
}

/** La zona que contiene el punto, o null si cae fuera de todas. */
export function zonaDe(zonas: Zona[], lon: number, lat: number): Zona | null {
  for (const z of zonas) {
    if (!enCaja(lon, lat, z.caja)) continue;
    if (z.poligonos.some((p) => enPoligono(lon, lat, p))) return z;
  }
  return null;
}

/**
 * Paso con el que se trocea una línea para repartirla entre zonas.
 *
 * Cada trocito se asigna entero a la zona donde cae su punto medio, así que el
 * error vive solo en los trocitos que cruzan un límite y no pasa de la mitad
 * del paso por cruce. Con veinticinco metros, una vía que atraviesa cinco
 * barrios se reparte con un error de decenas de metros sobre kilómetros: por
 * debajo de lo que vale la pena discutir, y sin traer una biblioteca de
 * recorte topológico para esto.
 */
export const PASO_TROCEO_M = 25;

/** Reparte los metros de una geometría lineal entre las zonas. */
export function longitudPorZona(
  g: GeoJSON.Geometry,
  zonas: Zona[],
): { porZona: Map<number, number>; fuera: number } {
  const porZona = new Map<number, number>();
  let fuera = 0;
  for (const sarta of sartas(g)) {
    for (let i = 0; i < sarta.length - 1; i++) {
      const [x1, y1] = sarta[i];
      const [x2, y2] = sarta[i + 1];
      const largo = distanciaGeo(x1, y1, x2, y2);
      if (largo === 0) continue;
      const trozos = Math.max(1, Math.ceil(largo / PASO_TROCEO_M));
      const cacho = largo / trozos;
      for (let t = 0; t < trozos; t++) {
        // Punto medio del trocito: interpolación lineal en grados, que a esta
        // escala no se distingue de la geodésica.
        const f = (t + 0.5) / trozos;
        const z = zonaDe(zonas, x1 + (x2 - x1) * f, y1 + (y2 - y1) * f);
        if (!z) {
          fuera += cacho;
          continue;
        }
        porZona.set(z.indice, (porZona.get(z.indice) ?? 0) + cacho);
      }
    }
  }
  return { porZona, fuera };
}

/** Rampa para los valores graduados: claro donde hay poco, oscuro donde mucho. */
/**
 * QUE MIDE UN RESULTADO, que no es lo mismo que cómo se guarda.
 *
 * Un conteo, un porcentaje y unos minutos son los tres números y los tres se
 * pintaban con la misma rampa azul. Pero no se leen igual: en un conteo más es
 * más y nada más; en unos minutos más es PEOR, y un mapa que pinta lo peor del
 * mismo azul suave que lo mejor obliga a leer la leyenda para saber hacia
 * dónde mirar. Y hay una diferencia que el azul escondía del todo: una zona
 * con cero equipamientos y una zona de la que no se sabe nada salían iguales.
 *
 * Así que cada herramienta dice qué mide y de ahí salen la paleta, el número
 * de clases, cómo se trata el cero y qué se escribe en la leyenda.
 */
export type Medida =
  | "cuenta"
  | "porcentaje"
  | "tiempo"
  | "distancia"
  | "superficie"
  | "longitud"
  | "indice"
  | "divergente"
  | "nominal";

/**
 * Las rampas, de claro a oscuro, cinco pasos.
 *
 * Son de ColorBrewer, que es lo que usa cualquier atlas serio: están pensadas
 * para que los pasos se distingan entre sí también en impresión en gris y para
 * las formas más comunes de daltonismo. No se inventan aquí.
 */
export const RAMPAS: Record<Medida, string[]> = {
  // Azul: más es más. La de siempre.
  cuenta: ["#dce7f1", "#a9c6de", "#6f9ec6", "#3f76ad", "#1b4f82"],
  // Verde azulado: una parte de un todo.
  porcentaje: ["#e5f5f9", "#ccece6", "#66c2a4", "#2ca25f", "#006d2c"],
  // Cálida: más minutos es peor, y el rojo lo dice sin leer la leyenda.
  tiempo: ["#ffffb2", "#fecc5c", "#fd8d3c", "#f03b20", "#bd0026"],
  // Cálida terrosa: más metros es peor, pero no es lo mismo que el tiempo.
  distancia: ["#ffffd4", "#fed98e", "#fe9929", "#d95f0e", "#993404"],
  // Verde: suelo.
  superficie: ["#edf8e9", "#bae4b3", "#74c476", "#31a354", "#006d2c"],
  // Gris azulado: trama, calle, kilómetros de red.
  longitud: ["#e8eaed", "#c3cbd4", "#94a3b3", "#657a90", "#3c5266"],
  // Morada: oferta, acceso, oportunidad. Más es mejor.
  indice: ["#f2f0f7", "#cbc9e2", "#9e9ac8", "#756bb1", "#54278f"],
  // Divergente: dos extremos y un centro que no es ni lo uno ni lo otro.
  divergente: ["#2166ac", "#92c5de", "#f7f7f7", "#f4a582", "#b2182b"],
  // Sin orden: colores que solo separan. No se usa como rampa.
  nominal: ["#4e79a7", "#f28e2b", "#59a14f", "#b07aa1", "#76b7b2"],
};

/** Doce colores que solo separan, para lo que no tiene orden. */
export const PALETA_NOMINAL = [
  "#4e79a7", "#f28e2b", "#59a14f", "#e15759", "#b07aa1", "#76b7b2",
  "#edc948", "#ff9da7", "#9c755f", "#86bcb6", "#d37295", "#8cd17d",
];

/**
 * El color del cero y el del sin dato, que NO son el mismo.
 *
 * El cero es un dato: esa zona recibió cero equipamientos y eso se sabe. El
 * sin dato es la ausencia de dato: esa zona no entró en el cálculo. Pintarlos
 * igual —que es lo que pasaba— convierte una medición en un hueco y al revés.
 */
export const COLOR_CERO = "#f4f6f8";
export const COLOR_SIN_DATO = "#d8d2cb";

/** Si el cero de esta medida significa «ninguno» y merece su propia clase. */
export const CERO_ES_NINGUNO: Record<Medida, boolean> = {
  cuenta: true,
  porcentaje: true,
  superficie: true,
  longitud: true,
  indice: true,
  // Cero minutos o cero metros es estar encima: es un valor, no una ausencia.
  tiempo: false,
  distancia: false,
  divergente: false,
  nominal: false,
};

/** Cómo se llama el cero de cada medida en la leyenda. */
export const ROTULO_CERO: Partial<Record<Medida, string>> = {
  cuenta: "Ninguno",
  porcentaje: "Nada",
  superficie: "Nada",
  longitud: "Ninguna",
  indice: "Ninguna",
};

export const RAMPA_GRADUADA = [
  "#dce7f1",
  "#a9c6de",
  "#6f9ec6",
  "#3f76ad",
  "#1b4f82",
];

/**
 * Cómo se pinta una capa de resultado por uno de sus campos.
 *
 * Dos modos, porque hay dos clases de resultado. Un conteo o unos kilómetros
 * son una escala —poco a mucho— y se parten en tramos. Un grado de Getis-Ord
 * no lo es: va de frío a caliente pasando por el cero, y cada grado tiene su
 * color y su significado, así que se pinta por coincidencia.
 */
export interface Tema {
  campo: string;
  /** Para la leyenda: qué mide el campo. */
  unidad: string;
  /** Modo escala: hay un color más que cortes. */
  cortes?: number[];
  colores?: string[];
  /**
   * Modo coincidencia: un color por valor exacto.
   *
   * El valor puede ser texto: así vale tanto para los grados de un hotspot
   * —números— como para una clasificación por categorías, que es lo que trae
   * casi cualquier capa municipal.
   */
  coincidencias?: { valor: number | string; color: string; rotulo: string }[];
  /**
   * El color de lo que no casa con ningún valor.
   *
   * Sin esto queda transparente, que para una rejilla de análisis es correcto
   * —no hay nada que decir de esa celda— pero para una categoría no: un punto
   * de un tipo que no estaba en la lista se volvería invisible, y un punto que
   * no se ve es un punto que no existe para quien mira el mapa.
   */
  respaldo?: string;
  /** Qué quiere decir que una pieza se quede sin color. */
  notaVacio?: string;
  /**
   * La clase del cero, cuando el cero significa «ninguno».
   *
   * Va aparte de los cortes porque no es un tramo: «hasta 2 registros» incluye
   * el cero y el uno, que son cosas distintas. Con su clase propia, la leyenda
   * dice «Ninguno» y el mapa lo pinta de un gris claro que no se confunde con
   * el primer tramo de la rampa.
   */
  cero?: { color: string; rotulo: string };
  /** Lo que se pinta donde no hay dato. Nunca el mismo color que el cero. */
  sinDato?: { color: string; rotulo: string };
  /** Qué mide el campo, de donde salieron la paleta y el trato del cero. */
  medida?: Medida;
}

/**
 * Cortes por cuantiles sobre los valores con dato.
 *
 * Los ceros quedan fuera del reparto a propósito. En un conteo por zona, la
 * mitad de las zonas puede estar vacía, y si los ceros entran en los cuantiles
 * se llevan dos clases enteras y todo lo que tiene algo se pinta igual. El
 * cero se dibuja con el color más claro y se dice en la leyenda.
 */
export function cortesCuantil(valores: number[], clases = 5): number[] {
  const conDato = valores
    .filter((v) => Number.isFinite(v) && v > 0)
    .sort((a, b) => a - b);
  if (conDato.length === 0) return [];
  const cortes: number[] = [];
  for (let i = 1; i < clases; i++) {
    const pos = (conDato.length - 1) * (i / clases);
    const bajo = Math.floor(pos);
    const alto = Math.ceil(pos);
    const v = conDato[bajo] + (conDato[alto] - conDato[bajo]) * (pos - bajo);
    // Cortes repetidos no separan nada: con pocos valores distintos salen
    // menos clases, y eso es lo honesto en vez de fingir cinco.
    if (cortes.length === 0 || v > cortes[cortes.length - 1]) cortes.push(v);
  }
  return cortes;
}

/**
 * Una cifra de leyenda con los decimales que hagan falta y ni uno más.
 *
 * Vive aquí y no en el panel porque la usan dos: el panel para escribir los
 * tramos y `temaEscala` para decidir si esos tramos se distinguen entre sí. Si
 * cada uno redondeara a su manera, la leyenda podría acabar diciendo dos veces
 * el mismo número sin que nadie lo hubiera previsto.
 */
export function cifraLeyenda(n: number): string {
  const magnitud = Math.abs(n);
  const decimales =
    magnitud >= 100 ? 0 : magnitud >= 10 ? 1 : magnitud >= 1 ? 2 : 3;
  return n.toLocaleString("es-EC", {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimales,
  });
}
