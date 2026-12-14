/**
 * Las capas del municipio, traídas en vivo del visor de territorio.
 *
 * El visor y CHASKI son las dos mitades de lo mismo: el visor tiene los datos
 * de casa preparados y publicados, y CHASKI tiene las herramientas para
 * cruzarlos con lo que traiga cada quien. Unirlos no pedía fusionar los dos
 * programas: bastaba con que CHASKI leyera lo que el visor ya publica.
 *
 * Y lo publica de verdad: las capas están en su sitio de GitHub Pages, que
 * responde con `Access-Control-Allow-Origin: *`, así que se leen desde aquí sin
 * intermediario. No se copia ni un archivo, no pesa ni un mega en este
 * repositorio, y cuando el visor actualice una capa, aquí entra la nueva.
 *
 * LAS CAPAS DE UNIDADES TRAEN MÁS QUE SU GEOMETRÍA. Plataformas, barrios,
 * parroquias y clasificación del suelo llegan con columnas que no se pueden
 * calcular aquí: la población del Censo 2022 repartida por edificios, el
 * reparto de cobertura del suelo de ESA WorldCover —cuánto de la unidad es
 * construido, cultivo, bosque o herbazal— y el volumen construido que sale de
 * Google Open Buildings 2023.
 *
 * Están ahí porque las fuentes de las que salen no caben en un navegador: la
 * cobertura es un ráster de 10 m y la edificación son 166.530 polígonos. Lo
 * que se analiza no es cada píxel ni cada edificio, es el agregado por unidad,
 * y eso cabe en unas columnas que se filtran, se pintan y se cruzan.
 *
 * Ninguna de las dos es cartografía oficial: son modelos, con sus errores
 * declarados, y sirven para comparar unidades entre sí, no para certificar
 * nada de un predio. Las dos son CC BY 4.0.
 *
 * La contrapartida está dicha donde se usa: esto depende de que el visor siga
 * publicado. Por eso las cuatro capas del ejemplo siguen viviendo en
 * `public/ejemplo/`, para que probar la aplicación nunca dependa de internet.
 */
import { leerArchivo, type Capa } from "./cargar";

/** De dónde salen. Es la dirección pública del visor, sin credencial ninguna. */
export const ORIGEN_VISOR =
  "https://alvarocmoya22-art.github.io/gadmr-visor-territorio/datos";

/**
 * QUIEN FIRMA CADA CAPA, que no es siempre el mismo.
 *
 * Casi todo el catálogo lo levanta y lo mantiene la Dirección de
 * Planificación y Hábitat y Desarrollo Urbano del GADM Riobamba. Las redes de
 * agua potable y alcantarillado no: son de Riobamba EP, la empresa pública
 * que tiene la competencia del servicio. Son dos casas distintas, y cuando
 * una cifra no cuadra hay que saber a cuál preguntarle, así que la capa lo
 * dice en vez de dejarlo en «el municipio».
 */
export const FUENTE_MUNICIPIO =
  "Capas del visor de territorio del GADM Riobamba, Dirección de Planificación " +
  "y Hábitat y Desarrollo Urbano (PHDU). Las redes de agua potable y " +
  "alcantarillado son de Riobamba EP. Lo derivado de OpenStreetMap es ODbL; " +
  "la edificación del cantón es de Google Open Buildings, CC BY 4.0.";

export interface CapaMunicipal {
  archivo: string;
  nombre: string;
  nota: string;
  /** Lo que ocupa, para que nadie se lleve una sorpresa con el catastro. */
  peso: string;
  /** Las que tardan y conviene traer solo cuando hacen falta. */
  pesada?: boolean;
  /**
   * `red` es el grafo de la vialidad, que no es GeoJSON y hay que convertir.
   *
   * Las demás no declaran nada: se bajan tal cual y se las pasa al mismo lector
   * que un archivo soltado a mano, que mira la extensión. Por eso el catálogo
   * puede ofrecer un shapefile en zip sin una línea de código nueva.
   */
  formato?: "geojson" | "red";
  /**
   * Que la capa llegue con el censo pegado, y por qué lado se pega.
   *
   * El visor publica la población aparte, en `poblacion.json`, porque no tiene
   * geometría propia: son cifras DE los barrios y DE las plataformas. Hasta
   * ahora solo las leía el modo Mirar para sus tarjetas, así que la capa que
   * uno se traía a la mesa venía sin una sola cifra de gente y no había manera
   * de filtrarla ni de pintarla por ahí.
   */
  poblacion?: "barrios" | "plataformas";
}

export const CAPAS_MUNICIPIO: CapaMunicipal[] = [
  {
    archivo: "plataformas.geojson",
    nombre: "Plataformas",
    nota: "18 plataformas del casco: Censo 2022, cobertura del suelo y volumen construido",
    peso: "43 KB",
    poblacion: "plataformas",
  },
  {
    archivo: "barrios.geojson",
    nombre: "Barrios",
    nota: "212 barrios urbanos: Censo 2022, cobertura del suelo y volumen construido",
    peso: "171 KB",
    poblacion: "barrios",
  },
  {
    archivo: "manzanas.geojson",
    nombre: "Manzanas",
    nota: "3.757 manzanas del INEC, con habitantes y viviendas del Censo 2022",
    peso: "2 MB",
    pesada: true,
  },
  {
    archivo: "clasificacion_suelo.geojson",
    nombre: "Clasificación del suelo",
    nota: "Lo urbano y lo rural del cantón, con población y cobertura del suelo",
    peso: "263 KB",
  },
  /*
   * La normativa del PUGS, polígono a polígono.
   *
   * La clasificación de arriba dice DÓNDE acaba lo urbano; esta dice QUÉ SE
   * PUEDE HACER en cada trozo de ello. Trece de sus campos son numéricos
   * —lote mínimo, pisos, alturas, COS, los tres retiros— así que se filtra y
   * se cruza como cualquier otra capa: «dame los PIT de más de cuatro pisos
   * que caen en tal barrio» es una pregunta que antes no se podía hacer.
   *
   * `texto_cortado` NO ES UN CAMPO DE RELLENO. El origen es un shapefile y un
   * campo de texto suyo no pasa de 254 bytes, así que 156 de los 170 traen
   * alguna lista de usos cortada —140 el uso prohibido—. La columna dice
   * cuáles, de modo que se pueden sacar de un análisis en vez de contarlos
   * como si la lista estuviera completa. Lo que acaba en «…» sigue en la
   * ordenanza y no en este archivo.
   */
  {
    archivo: "pit_urbano.geojson",
    nombre: "Polígonos de intervención · PUGS",
    nota:
      "170 PIT del suelo urbano: tratamiento, lote mínimo, pisos, COS, " +
      "retiros y usos · 156 traen alguna lista de usos cortada en el origen",
    peso: "625 KB",
  },
  {
    archivo: "limite_urbano.geojson",
    nombre: "Límite urbano",
    nota: "La ciudad y las 13 cabeceras de las parroquias rurales",
    peso: "28 KB",
  },
  {
    archivo: "parroquias_canton.geojson",
    nombre: "Parroquias",
    nota: "17 del cantón: Censo 2022, cobertura del suelo y volumen construido",
    peso: "229 KB",
  },
  {
    archivo: "equipamientos.geojson",
    nombre: "Equipamientos",
    nota: "1.083 equipamientos con su tipo y estado",
    peso: "430 KB",
  },
  {
    archivo: "proyectos.geojson",
    nombre: "Proyectos 2026",
    nota: "41 proyectos con monto, estado y tipología",
    peso: "21 KB",
  },
  {
    archivo: "red.json",
    nombre: "Vialidad",
    nota: "17.636 tramos, 1.931 km, con la altitud de cada nodo",
    peso: "2 MB",
    pesada: true,
    formato: "red",
  },
  /*
   * NO HAY UNA SEGUNDA CAPA DE EDIFICACIÓN, y es a propósito.
   *
   * Estuvo la de OpenStreetMap —`edificios.geojson`, 6.039 huellas del área
   * urbana con la altura declarada— al lado de esta. Dos capas que se llaman
   * casi igual, se dibujan igual y dan cifras distintas sobre la misma
   * manzana: la pregunta «¿cuántas edificaciones hay?» pasaba a tener dos
   * respuestas sin que nada en pantalla dijera cuál contestaba a qué. Un
   * número equivocado esperando su turno, que es justo lo que este programa
   * existe para no producir.
   *
   * Si alguna vez hace falta lo declarado frente a lo estimado, el archivo
   * sigue publicado en el visor y se suelta a mano. Lo que no vuelve es a
   * ofrecer las dos en la misma lista.
   */
  /*
   * La edificación del cantón entero, la misma que el visor extruye.
   *
   * Viaja como shapefile en zip y no como GeoJSON porque en GeoJSON son 50 MB
   * que se quedarían para siempre en el historial del repositorio del visor;
   * así son 12,7 MB. El lector la abre por la extensión, igual que si alguien
   * la soltara desde el escritorio.
   *
   * NO ES LA CAPA DE TESELAS DEL VISOR, aunque salga del mismo script y del
   * mismo dato. Las teselas vienen recortadas por el borde de cada cuadro: un
   * edificio a caballo entre dos sale dos veces y con la mitad del área cada
   * vez. Eso se puede pintar y no se puede contar, y aquí lo que se hace es
   * contar, así que la capa entera viene con cada objeto completo.
   *
   * LA ALTURA NO ESTÁ MEDIDA. La estima un modelo sobre imágenes de 10 m, con
   * un error típico de metro y medio a dos. Sirve para análisis por zonas y
   * para priorizar inspecciones; no certifica los pisos de un predio. Por eso
   * lo dice la nota, que es lo que se lee antes de traerla y lo que queda
   * escrito en el origen de la capa.
   */
  {
    archivo: "edificaciones_2023.zip",
    nombre: "Edificación del cantón",
    nota:
      "166.530 edificaciones con altura ESTIMADA por modelo (±1,5–2 m), " +
      "pisos, superficie y parroquia · Google Open Buildings 2023, CC BY 4.0",
    peso: "12,7 MB",
    pesada: true,
  },
  /*
   * LAS DOS REDES SON DE RIOBAMBA EP, no de la Dirección de PHDU.
   *
   * Lo dice la nota de cada una porque es lo que se lee antes de traerla y lo
   * que queda escrito en el origen de la capa. El 58 % del alcantarillado es
   * combinado —una sola tubería para aguas servidas y para lluvia— y eso va
   * en la nota por la misma razón: condiciona cualquier cuenta sobre
   * tratamiento y explica los desbordes.
   *
   * El padrón de abonados NO se publica. Son 18.280 puntos con número de
   * cuenta, medidor, clave catastral, dirección y fotografía: identifica un
   * hogar. De ahí solo pueden salir agregados por manzana.
   */
  {
    archivo: "red_agua_potable.geojson",
    nombre: "Red de agua potable",
    nota:
      "10.443 tramos, 812 km de PVC con su diámetro · Riobamba EP, " +
      "levantamiento de noviembre de 2026",
    peso: "2,6 MB",
    pesada: true,
  },
  {
    archivo: "red_alcantarillado.geojson",
    nombre: "Red de alcantarillado",
    nota:
      "9.167 tramos, 574 km con material, diámetro y tipo · el 58 % es " +
      "combinado · Riobamba EP, levantamiento de noviembre de 2026",
    peso: "2,6 MB",
    pesada: true,
  },
  {
    archivo: "catastro.geojson",
    nombre: "Catastro",
    nota: "41.681 predios con clave catastral y superficie",
    peso: "15 MB",
    pesada: true,
  },
];

/** Lo que trae el agregado de población que publica el visor. */
export interface Poblacion {
  fuente: string;
  barrios: Record<string, { nombre: string; pob: number; viv: number }>;
  plataformas: Record<string, { pob: number; viv: number }>;
}

let cache: Poblacion | null = null;

/** El agregado de población, traído una sola vez. */
export async function cargarPoblacion(): Promise<Poblacion | null> {
  if (cache) return cache;
  try {
    const resp = await fetch(`${ORIGEN_VISOR}/poblacion.json`);
    if (!resp.ok) return null;
    cache = (await resp.json()) as Poblacion;
    return cache;
  } catch {
    return null;
  }
}

/**
 * El dato de un barrio, que se busca por su puesto pero se confirma por su
 * nombre.
 *
 * El agregado va indexado por la posición del barrio en el archivo, así que
 * basta con que el visor publique los barrios en otro orden para que cada uno
 * se lleve la población de su vecino, y nada en el mapa lo delataría: las
 * cifras seguirían siendo plausibles. Por eso se compara el nombre, y si no
 * cuadra se prefiere dejar al barrio sin cifra. Es la misma regla con la que
 * el modo Mirar arma sus tarjetas; aquí no se afloja.
 */
function datoDeBarrio(
  censo: Poblacion,
  f: GeoJSON.Feature,
  i: number,
): { pob: number; viv: number } | null {
  const dato = censo.barrios[String(i)];
  if (!dato) return null;
  const nombre = String(f.properties?.nombre ?? "")
    .trim()
    .toUpperCase();
  return dato.nombre.trim().toUpperCase() === nombre ? dato : null;
}

/**
 * La capa con el censo pegado a cada pieza.
 *
 * Tres columnas: `habitantes`, `viviendas` y `densidad_hab_km2`. La densidad
 * no es un adorno: los barrios van de 1,7 a 33 hectáreas, y un mapa pintado
 * por habitantes sobre piezas tan distintas dice sobre todo cuál es grande.
 *
 * A lo que no tiene dato no se le pone un cero: se le deja la columna vacía.
 * Un cero es una afirmación —«aquí no vive nadie»— y lo que pasa de verdad es
 * que el censo no lo cubre. El pintado graduado ya ignora lo vacío, así que
 * esas piezas salen sin color en vez de salir como las más despobladas.
 */
function conPoblacion(
  geo: GeoJSON.FeatureCollection,
  lado: "barrios" | "plataformas",
  censo: Poblacion | null,
): GeoJSON.FeatureCollection {
  if (!censo) return geo;
  return {
    ...geo,
    features: geo.features.map((f, i) => {
      const dato =
        lado === "plataformas"
          ? (censo.plataformas[String(f.properties?.clave ?? "")] ?? null)
          : datoDeBarrio(censo, f, i);
      if (!dato) return f;
      const props: NonNullable<GeoJSON.GeoJsonProperties> = {
        ...f.properties,
        habitantes: dato.pob,
        viviendas: dato.viv,
      };
      // La superficie que publica el visor, que es la que la capa ya enseña en
      // su tabla: la densidad tiene que cuadrar con lo que se ve al lado.
      const ha = Number(f.properties?.area_ha);
      if (Number.isFinite(ha) && ha > 0) {
        props.densidad_hab_km2 = Math.round((dato.pob * 100) / ha);
      }
      return { ...f, properties: props };
    }),
  };
}

/** Una arista del grafo: nodo, nodo, metros y la sarta de puntos. */
type Arista = [number, number, number, number[][]];

/**
 * El grafo de la vialidad, convertido a líneas.
 *
 * `red.json` no es GeoJSON: es la red que usa el visor para calcular isócronas,
 * con sus nodos y sus aristas. Cada arista ya trae su trazado y sus metros
 * medidos, así que pasarla a líneas es recorrerla, y a cambio la vialidad entra
 * en CHASKI como una capa más.
 */
function deRed(datos: { aristas?: Arista[] }): GeoJSON.FeatureCollection {
  const rasgos: GeoJSON.Feature[] = [];
  for (const a of datos.aristas ?? []) {
    const trazado = a[3];
    if (!trazado || trazado.length < 2) continue;
    rasgos.push({
      type: "Feature",
      geometry: { type: "LineString", coordinates: trazado },
      properties: { metros: a[2] },
    });
  }
  return { type: "FeatureCollection", features: rasgos };
}

/** Trae una capa del visor y la deja lista para analizar. */
export async function traerDelVisor(entrada: CapaMunicipal): Promise<Capa> {
  const resp = await fetch(`${ORIGEN_VISOR}/${entrada.archivo}`);
  if (!resp.ok) throw new Error(`el visor respondió ${resp.status}`);

  if (entrada.formato === "red") {
    const geo = deRed(await resp.json());
    if (geo.features.length === 0) throw new Error("la red vial llegó vacía");
    // Se vuelve a pasar por el lector normal para que describa su tabla igual
    // que cualquier otra capa, sin un camino especial que pueda divergir.
    const archivo = new File(
      [JSON.stringify(geo)],
      `${entrada.nombre}.geojson`,
    );
    const { capa } = await leerArchivo(archivo);
    return {
      ...capa,
      nombre: entrada.nombre,
      origen: `Visor · ${entrada.nota}`,
      fuente: { tipo: "municipio", archivo: entrada.archivo },
    };
  }

  // Con censo hay que abrir el GeoJSON para pegarle las columnas y volverlo a
  // cerrar. Si el agregado no llega, la capa entra igual pero sin ellas: que
  // falte la población no es motivo para quedarse sin los barrios.
  const archivo = entrada.poblacion
    ? new File(
        [
          JSON.stringify(
            conPoblacion(
              JSON.parse(await resp.text()) as GeoJSON.FeatureCollection,
              entrada.poblacion,
              await cargarPoblacion(),
            ),
          ),
        ],
        entrada.archivo,
      )
    : new File([await resp.blob()], entrada.archivo);
  const { capa } = await leerArchivo(archivo);
  return {
    ...capa,
    nombre: entrada.nombre,
    origen: `Visor · ${entrada.nota}`,
    fuente: { tipo: "municipio", archivo: entrada.archivo },
  };
}

/** Una sola capa del municipio, por su nombre de archivo. */
export async function traerPorArchivo(archivo: string): Promise<Capa | null> {
  const entrada = CAPAS_MUNICIPIO.find((c) => c.archivo === archivo);
  return entrada ? traerDelVisor(entrada) : null;
}

/** Trae varias, y dice cuáles fallaron en vez de rendirse con la primera. */
export async function traerVarias(
  entradas: CapaMunicipal[],
): Promise<{ capas: Capa[]; fallos: string[] }> {
  const capas: Capa[] = [];
  const fallos: string[] = [];
  for (const entrada of entradas) {
    try {
      capas.push(await traerDelVisor(entrada));
    } catch (e) {
      fallos.push(
        `${entrada.nombre}: ${e instanceof Error ? e.message : "no se pudo traer"}.`,
      );
    }
  }
  return { capas, fallos };
}
