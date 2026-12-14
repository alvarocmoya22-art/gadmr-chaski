/**
 * CHASKI · analizador de capas del GADM Riobamba.
 *
 * El visor de territorio responde preguntas que ya estaban planteadas: sus
 * capas se preparan con scripts que alguien corre desde su máquina, y para
 * añadir una pregunta nueva hay que tocar el código. Esto es lo contrario:
 * entra la capa que sea y el análisis se corre encima en el momento.
 *
 * Tres puertas a lo mismo. **Preguntas** rellena por dentro la herramienta que
 * toca, y es lo que de verdad separa esto de GOAT, cuya caja está escrita para
 * quien ya sabe SIG. **Herramientas** es esa caja entera. **Informe** corre
 * media docena de análisis seguidos y deja el diagnóstico escrito y una lámina
 * para imprimir, que es lo que pide una dirección cuando termina una campaña.
 *
 * Todo pasa en el navegador. No hay servidor que mantener ni datos que viajen
 * a ningún sitio, que para información municipal sin publicar es la única
 * respuesta aceptable mientras no haya una base institucional detrás.
 *
 * El nombre es el chaski, el mensajero que corría los caminos del
 * Tahuantinsuyo llevando información de un tambo al siguiente.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Mapa, { type Captura } from "./components/Mapa";
import PanelCapas from "./components/PanelCapas";
import PanelFlujo from "./components/PanelFlujo";
import Constructor from "./components/Constructor";
import {
  correrFlujo,
  valoresIniciales,
  type Marcha,
  type Paso,
} from "./lib/flujo";
import PanelGuiado from "./components/PanelGuiado";
import PanelInforme, {
  analisisDeLaMesa,
  INFORME_INICIAL,
  type AjustesInforme,
} from "./components/PanelInforme";
import PanelBase from "./components/PanelBase";
import Lamina from "./components/Lamina";
import { idNuevo, leerArchivo, nombreLibre, type Capa } from "./lib/cargar";
import {
  cajaDeCapa,
  piezasDe,
  puntosDe,
  recuadroDe,
  type PuntoAnalisis,
} from "./lib/ambito";
import { HERRAMIENTAS, type Herramienta } from "./lib/herramientas";
import { diagnosticar, type Informe } from "./lib/diagnostico";
import { recorteDe, zonaDeCapa } from "./lib/zona";
import {
  explicarFallo,
  listarColecciones,
  traerColeccion,
  type Coleccion,
} from "./lib/ogc";
import {
  CONEXIONES_SUGERIDAS,
  cabeceraDe,
  guardar as guardarConexion,
  listar as listarConexiones,
  olvidar as olvidarConexion,
  urlDe,
  type Conexion,
} from "./lib/conexiones";
import { ENTRADA, RECETAS } from "./lib/recetas";
import { FUENTE_EJEMPLO, cargarEjemplo, traerDelEjemplo } from "./lib/ejemplo";
import {
  FUENTE_MUNICIPIO,
  traerPorArchivo,
  traerVarias,
  type CapaMunicipal,
} from "./lib/municipio";
import {
  MESA_ACTUAL,
  cuandoLegible,
  guardar as guardarMesa,
  olvidar as olvidarMesa,
  pesoLegible,
  reconstruir,
  traer as traerMesa,
  type Mesa,
} from "./lib/mesa";
import { TODA_LA_CATEGORIA } from "./lib/hotspot";
import { MAPA_BASE_INICIAL } from "./config/mapasBase";
import { numero } from "./lib/format";
import { filtrada } from "./lib/filtro";

/** Lo que hay que dibujar del último cálculo, además de su capa. */
interface Ultimo {
  puntos: PuntoAnalisis[];
  ambito: GeoJSON.FeatureCollection | null;
  capaId: string;
}

/**
 * Las tres puertas a lo mismo.
 *
 * **Mirar** es el territorio de casa, sin una sola herramienta a la vista.
 * **Analizar** es traer lo tuyo y cruzarlo. **Contar** es el informe y la
 * lámina. Un solo mapa y una sola lista de capas debajo de las tres: cambiar
 * de modo no pierde nada de lo que haya en pantalla.
 */
type Modo = "mirar" | "analizar" | "contar";

/** Dentro de Analizar, por dónde se entra. */
type SubModo = "preguntas" | "herramientas";

/**
 * Los modos de antes, cuando el panel tenía tres pestañas y no había modos.
 *
 * Una mesa guardada con el nombre viejo se recupera igual: convertirla cuesta
 * tres líneas y tirarla costaría el trabajo de quien la guardó.
 */
const MODOS_VIEJOS: Record<string, Modo> = {
  guiado: "analizar",
  herramientas: "analizar",
  informe: "contar",
};

export default function App() {
  const [capas, setCapas] = useState<Capa[]>([]);
  const [cargando, setCargando] = useState(false);
  const [recados, setRecados] = useState<{ texto: string; mal: boolean }[]>([]);
  const [modo, setModo] = useState<Modo>("mirar");
  const [subModo, setSubModo] = useState<SubModo>("preguntas");
  /*
   * Si el panel está desplegado sobre el mapa.
   *
   * Con el mapa a sangre, el panel le tapa un tercio. Antes no hacía falta
   * poder cerrarlo porque el mapa vivía al lado y nunca quedaba oculto; ahora
   * sí, y es lo primero que uno busca cuando quiere mirar el resultado que
   * acaba de salir.
   */
  const [panelAbierto, setPanelAbierto] = useState(true);

  // Bases de datos
  const [conexiones, setConexiones] = useState<Conexion[]>([]);
  const [conexionElegida, setConexionElegida] = useState("");
  /*
   * La clave del servicio vive aquí y no en el almacén: se pierde al cerrar la
   * pestaña, que es lo que debe pasar con una contraseña en un equipo
   * compartido.
   */
  const [claveServicio, setClaveServicio] = useState("");
  const [colecciones, setColecciones] = useState<Coleccion[]>([]);
  const [conectando, setConectando] = useState(false);
  const [trayendo, setTrayendo] = useState<string | null>(null);
  const [avanceBase, setAvanceBase] = useState<string | null>(null);
  const [errorBase, setErrorBase] = useState<string | null>(null);

  // Modo Mirar
  /**
   * La capa que hace de zona, si alguna.
   *
   * Es el reemplazo generico de la escalera de Mirar: cualquier capa de
   * areas, filtrada como uno quiera, recorta a las demas. Manda sobre el
   * ambito de Mirar cuando esta puesta, porque es una eleccion explicita y
   * reciente frente a un desplegable que pudo quedarse de antes.
   */
  const [zonaId, setZonaId] = useState<string | null>(null);

  // Modo guiado
  const [recetaClave, setRecetaClave] = useState<string | null>(null);
  const [valoresGuiado, setValoresGuiado] = useState<Record<string, string>>(
    {},
  );

  // Modo herramientas
  const [capaId, setCapaId] = useState<string | null>(null);

  // Informe
  const [ajustesInforme, setAjustesInforme] =
    useState<AjustesInforme>(INFORME_INICIAL);
  /*
   * Si el usuario ya toco el formulario del informe.
   *
   * Mientras no lo haya tocado, los huecos se rellenan solos con lo que hay
   * en la mesa. En cuanto elige algo —aunque sea «sin reparto por zonas», que
   * es un hueco vacio a proposito— se deja de adivinar: una propuesta que
   * vuelve a aparecer despues de que la quiten no es una ayuda, es una
   * discusion.
   */
  const [informeTocado, setInformeTocado] = useState(false);
  /*
   * Con que ajustes se calculo el informe que hay en pantalla.
   *
   * Hace falta desde que se arma solo: uno entra en Contar, sale el informe,
   * y despues cambia el limite o la capa de zonas. El formulario dice una
   * cosa y las cifras de abajo son de otra, sin nada que lo delate. Guardar
   * los ajustes usados permite decirlo.
   */
  const [ajustesUsados, setAjustesUsados] = useState<AjustesInforme | null>(
    null,
  );
  const [informe, setInforme] = useState<Informe | null>(null);
  const [capaInforme, setCapaInforme] = useState<string | null>(null);
  const [laminaAbierta, setLaminaAbierta] = useState(false);
  const [captura, setCaptura] = useState<Captura | null>(null);

  const [ultimo, setUltimo] = useState<Ultimo | null>(null);
  const [calculando, setCalculando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapaBase, setMapaBase] = useState(MAPA_BASE_INICIAL);
  const [encuadre, setEncuadre] = useState<
    [number, number, number, number] | null
  >(null);
  const capturaRef = useRef<(() => Promise<Captura | null>) | null>(null);

  // La mesa de trabajo: lo guardado y lo que se ofrece recuperar al entrar.
  const [mesaGuardada, setMesaGuardada] = useState<Mesa | null>(null);
  const [ofrecida, setOfrecida] = useState<Mesa | null>(null);
  const [recuperando, setRecuperando] = useState(false);

  const receta = RECETAS.find((r) => r.clave === recetaClave) ?? null;

  /**
   * Elegir una lectura del asistente: receta y huecos de una vez.
   *
   * Los valores por omisión no se ponen aquí: los pone ya `interpretar`, que
   * rellena cada hueco numérico con el suyo cuando la frase no trae un número.
   * Si se pusieran también aquí, se machacarían los que el usuario escribió.
   */
  const elegirSugerencia = useCallback(
    (receta: string, valores: Record<string, string>) => {
      setRecetaClave(receta);
      setValoresGuiado(valores);
      setError(null);
    },
    [],
  );

  /*
   * TODO LO QUE ENTRA EN LA MESA PASA POR AQUI, para no repetir nombre.
   *
   * Da igual si viene del catalogo, de un archivo, de una herramienta, de un
   * flujo o del informe: si ya hay una capa que se llama asi, la nueva se
   * numera. Dos capas con el mismo nombre son dos respuestas sin forma de
   * saber cual contesta a que, y en el informe son dos secciones con el mismo
   * titulo —que fue exactamente lo que salio impreso con dos «Puntos
   * calientes · Equipamientos» uno debajo del otro—.
   */
  const sinChocar = (nuevas: Capa[], previas: Capa[]): Capa[] => {
    const usados = previas.map((c) => c.nombre);
    const ocupados = new Set(previas.map((c) => c.id));
    return nuevas.map((c) => {
      const nombre = nombreLibre(c.nombre, usados);
      usados.push(nombre);
      /*
       * Y EL IDENTIFICADOR TAMBIEN TIENE QUE SER UNICO.
       *
       * Dos capas con el mismo id son la misma capa para React, que entonces
       * pinta una sola de las dos y deja la otra fuera de la lista, del mapa y
       * de los desplegables de las herramientas —sin un error, solo
       * faltando—. Pasa al recuperar una mesa cuyas capas del municipio se
       * vuelven a pedir mientras las guardadas ya estan puestas.
       */
      const id = ocupados.has(c.id) ? idNuevo() : c.id;
      ocupados.add(id);
      return nombre === c.nombre && id === c.id ? c : { ...c, nombre, id };
    });
  };

  /** Mete capas nuevas en la lista y deja el mapa mirándolas. */
  const recibir = useCallback(
    (nuevas: Capa[]) => {
      if (nuevas.length === 0) return;
      setCapas((previas) => [...previas, ...sinChocar(nuevas, previas)]);
      const caja = cajaDeCapa(nuevas[0]);
      /*
       * Una caja imposible no se usa, y se dice.
       *
       * El catastro trae predios con coordenadas fuera de rango. Antes, la
       * caja que salía de ellos hacía estallar el encuadre del mapa y con él
       * la aplicación entera: pantalla negra, sin mensaje. Ahora no se
       * encuadra y se avisa de que esa capa tiene geometría mal ubicada, que
       * es un problema del dato y conviene mirarlo en la base.
       */
      const cajaPosible =
        caja !== null &&
        Math.abs(caja[0]) <= 180 &&
        Math.abs(caja[2]) <= 180 &&
        Math.abs(caja[1]) <= 90 &&
        Math.abs(caja[3]) <= 90;
      if (caja && cajaPosible) setEncuadre(caja);
      if (caja && !cajaPosible) {
        setRecados([
          {
            texto: `«${nuevas[0].nombre}» trae alguna geometría con coordenadas imposibles, así que no se encuadra sola. Lo demás se dibuja; esa pieza está mal en la base.`,
            mal: true,
          },
        ]);
      }
      if (!capaId) setCapaId(nuevas[0].id);
    },
    [capaId],
  );

  const leer = useCallback(
    async (archivos: FileList | File[]) => {
      setCargando(true);
      const nuevos: { texto: string; mal: boolean }[] = [];
      const nuevas: Capa[] = [];
      for (const archivo of Array.from(archivos)) {
        try {
          const { capa: leida, aviso } = await leerArchivo(archivo);
          nuevas.push(leida);
          nuevos.push({
            texto: `${leida.nombre}: ${numero(leida.geo.features.length)} registros.`,
            mal: false,
          });
          if (aviso) nuevos.push({ texto: aviso, mal: false });
        } catch (e) {
          nuevos.push({
            texto: `${archivo.name}: ${e instanceof Error ? e.message : "no se pudo leer."}`,
            mal: true,
          });
        }
      }
      recibir(nuevas);
      setRecados(nuevos);
      setCargando(false);
    },
    [recibir],
  );

  const ejemplo = useCallback(async () => {
    setCargando(true);
    const { capas: nuevas, fallos } = await cargarEjemplo();
    recibir(nuevas);
    setRecados([
      ...(nuevas.length
        ? [
            {
              texto: `${FUENTE_EJEMPLO} Ya puedes elegir una pregunta.`,
              mal: false,
            },
          ]
        : []),
      ...fallos.map((f) => ({ texto: f, mal: true })),
    ]);
    setCargando(false);
  }, [recibir]);

  const municipio = useCallback(
    async (entradas: CapaMunicipal[]) => {
      setCargando(true);
      const { capas: nuevas, fallos } = await traerVarias(entradas);
      recibir(nuevas);
      setRecados([
        ...(nuevas.length
          ? [
              {
                texto: `${nuevas.map((c) => c.nombre).join(", ")}. ${FUENTE_MUNICIPIO}`,
                mal: false,
              },
            ]
          : []),
        ...fallos.map((f) => ({ texto: f, mal: true })),
      ]);
      setCargando(false);
    },
    [recibir],
  );

  /**
   * Corre una herramienta y mete el resultado en la lista de capas.
   *
   * Es el único camino: las preguntas y la caja de herramientas acaban las dos
   * aquí, con la misma capa, la misma herramienta y los mismos valores.
   */
  /*
   * Esto va ANTES de los ejecutores a proposito.
   *
   * `ejecutar`, el flujo y el informe corren sobre `preparadas`, asi que
   * tienen que poder declararla en sus dependencias. Declarada despues, la
   * lista de dependencias se evalua con la variable aun sin inicializar; y
   * dejandola fuera de la lista, el ejecutor se queda con el recorte de
   * antes y calcula sobre la zona anterior sin que nada lo diga.
   */
  /**
   * LAS CAPAS PREPARADAS: la mesa recortada a la zona elegida en Mirar.
   *
   * Esto es lo que ve todo el programa menos la mesa misma: el mapa, las
   * herramientas, los flujos y el informe. Elegir una zona en Mirar no es
   * mirar: es DEJAR PREPARADO sobre qué se trabaja.
   *
   * ANTES NO ERA ASI, Y ESE ERA EL FALLO. El recorte se calculaba dentro de
   * `dibujo` y `dibujo.capas` solo se le pasaba al mapa; las herramientas
   * recibian `capas`, la mesa entera. Se elegia «Urbano», el mapa enseñaba lo
   * urbano, se pasaba a Analizar y la cuenta salia sobre el canton entero sin
   * que nada lo dijera. Un numero equivocado que no se queja es el peor de
   * los fallos, porque acaba en un informe.
   *
   * No depende del modo a proposito: la zona se elige en Mirar pero vale
   * mientras siga elegida, que es justo lo que hace falta para ir a Analizar
   * con ella puesta. Y la mesa no se toca: al volver a «Todo el canton»
   * reaparece todo.
   */
  const preparadas = useMemo(() => {
    /*
     * Dos recortes, y en este orden.
     *
     * Primero el filtro de cada capa por su tabla —`clase = urbano`—, que es
     * una propiedad de la capa y no sabe nada del territorio. Despues el
     * recorte a la capa-zona, que si sabe. Al reves daria lo mismo en el
     * resultado pero costaria mas: la zona se mide contra menos rasgos si el
     * filtro ya quito los que no interesan.
     */
    const filtradas = capas.map(filtrada);
    if (!zonaId) return filtradas;

    const molde = filtradas.find((x) => x.id === zonaId);
    const zona = molde ? zonaDeCapa(molde) : null;
    if (!zona) return filtradas;

    const recorte = recorteDe(zona, filtradas);
    return filtradas.map((c) => {
      // La capa que hace de molde no se recorta contra si misma.
      if (c.id === zonaId) return c;
      const geo = recorte.get(c.id);
      return geo ? { ...c, geo } : c;
    });
  }, [zonaId, capas]);

  const ejecutar = useCallback(
    (
      laCapa: Capa,
      laHerramienta: Herramienta,
      losValores: Record<string, string>,
    ) => {
      setCalculando(true);
      setError(null);
      /*
       * Un cuadro de espera antes de calcular. Los cálculos son sincrónicos y
       * con una rejilla fina pueden tardar un par de segundos; sin esta pausa
       * el navegador no llega a pintar el «Calculando…» y la pantalla se queda
       * congelada sin explicar por qué.
       */
      setTimeout(() => {
        /*
         * Sobre las capas PREPARADAS, no sobre la mesa entera.
         *
         * Y la capa de entrada tambien: si esta recortada en el mapa pero se
         * le pasa entera a la herramienta, el resultado habla de un
         * territorio que no es el que se esta mirando.
         */
        const laPreparada = preparadas.find((c) => c.id === laCapa.id) ?? laCapa;
        const salida = laHerramienta.correr({
          capa: laPreparada,
          valores: losValores,
          capas: preparadas,
        });
        if ("error" in salida) {
          setError(salida.error);
          setCalculando(false);
          return;
        }
        setCapas((previas) => [
          ...sinChocar([salida.capa], previas),
          ...previas,
        ]);
        setUltimo({
          puntos: salida.puntos ?? [],
          ambito: salida.ambito ?? null,
          capaId: salida.capa.id,
        });
        setRecados(salida.aviso ? [{ texto: salida.aviso, mal: false }] : []);
        setCalculando(false);
      }, 30);
    },
    [preparadas],
  );

  /*
   * El flujo: los pasos y cómo quedó cada uno la última vez que corrió.
   *
   * Los pasos se guardan con la mesa —son el trabajo—, y las marchas no: son
   * el resultado de haber corrido, y al volver mañana los datos pueden ser
   * otros. Enseñar un «bien» de ayer sobre una capa que cambió sería mentir.
   */
  const [pasos, setPasos] = useState<Paso[]>([]);
  const [marchas, setMarchas] = useState<Marcha[]>([]);
  const [constructorAbierto, setConstructorAbierto] = useState(false);

  const correrElFlujo = useCallback(() => {
    if (pasos.length === 0) return;
    setCalculando(true);
    setError(null);
    // La misma pausa que en una herramienta suelta: los cálculos son
    // sincrónicos y sin esto el navegador no llega a pintar el «Corriendo…».
    setTimeout(() => {
      // Sobre las capas preparadas, igual que una herramienta suelta: un
      // flujo es una cadena de ellas y no puede mirar otro territorio.
      const { marchas: nuevas, hechos } = correrFlujo(pasos, preparadas);
      setMarchas(nuevas);
      /*
       * Solo se enseña en el mapa lo que dejó el ÚLTIMO paso que salió bien.
       *
       * Las capas intermedias existen y se pueden guardar una a una desde su
       * paso; volcarlas todas a la mesa en cada carrera la llenaría de
       * resultados que nadie pidió y que además cambian al volver a correr.
       */
      const ultima = [...nuevas].reverse().find((m) => m.capa)?.capa;
      if (ultima) {
        setCapas((previas) => {
          const resto = previas.filter((c) => c.id !== ultima.id);
          return [...sinChocar([ultima], resto), ...resto];
        });
        setUltimo({ puntos: [], ambito: null, capaId: ultima.id });
      }
      const fallo = nuevas.find((m) => m.estado === "mal");
      if (fallo) {
        const cual = pasos.findIndex((x) => x.id === fallo.paso) + 1;
        setError(`El flujo se paró en el paso ${cual}: ${fallo.error}`);
      }
      setCalculando(false);
      void hechos;
    }, 30);
  }, [pasos, preparadas]);

  /** Deja en la mesa la capa que produjo un paso. */
  const guardarDeFlujo = useCallback((c: Capa) => {
    setCapas((previas) =>
      previas.some((x) => x.id === c.id)
        ? previas
        : [...sinChocar([c], previas), ...previas],
    );
  }, []);

  const correrReceta = useCallback(() => {
    if (!receta) return;
    const entrada = capas.find((c) => c.id === valoresGuiado[ENTRADA]);
    if (!entrada) {
      setError("Elige la capa que falta en la frase.");
      return;
    }
    const h = HERRAMIENTAS.find((x) => x.clave === receta.herramienta);
    if (!h) {
      setError("Esa pregunta todavía no tiene herramienta detrás.");
      return;
    }
    const { [ENTRADA]: _entrada, ...resto } = valoresGuiado;
    void _entrada;
    ejecutar(entrada, h, {
      ...valoresIniciales(h.clave),
      ...(receta.fijos ?? {}),
      ...resto,
    });
  }, [receta, valoresGuiado, capas, ejecutar]);

  /**
   * El informe: el diagnóstico escrito y las dos capas que lo ilustran.
   *
   * El reparto por zona y los puntos calientes se corren con las mismas
   * herramientas de la caja, no con una copia: así el mapa de la lámina y las
   * cifras del informe no pueden contradecirse.
   */
  const correrInforme = useCallback(() => {
    /*
     * Las tres capas salen de `preparadas`, no de la mesa.
     *
     * Las zonas ya salian de ahi, pero los registros y el limite no, y eso es
     * un informe que se contradice solo: con una zona puesta repartia los
     * 1.083 equipamientos del canton entre los barrios recortados, y los 24
     * que caen fuera de la zona acababan contados en «registros fuera de toda
     * zona», como si fuera un hallazgo. La densidad salia sobre la superficie
     * del limite sin recortar, asi que tambien estaba mal.
     *
     * Acotar no sirve de nada si el informe no obedece: es justo donde un
     * numero equivocado hace mas dano, porque sale impreso y nadie lo vuelve
     * a mirar.
     */
    /*
     * EL INFORME DE ANALISIS NO PASA POR AQUI, y es una rama aparte a proposito.
     *
     * Sin diagnostico general no hace falta ni capa de registros, ni ambito,
     * ni zonas: el informe son los analisis que ya estan hechos. Mientras
     * compartio camino con el otro, pedia una capa de registros que no usaba
     * para nada mas que para titular —y la titulaba mal: «Informe ·
     * Equipamientos» encima de un informe que hablaba de 166.530
     * edificaciones, con «1.083 equipamientos» de fuente al pie—. Ademas
     * calculaba el punto representante de cada registro y recortaba el
     * ambito para tirarlo despues.
     */
    if (!ajustesInforme.bateria) {
      const deLaMesa = analisisDeLaMesa(preparadas);
      if (deLaMesa.length === 0) return;
      setCalculando(true);
      setError(null);
      setTimeout(() => {
        setInforme({
          titulo: "Informe territorial",
          subtitulo:
            deLaMesa.length === 1
              ? `Un análisis · ${deLaMesa[0].nombre}`
              : `${numero(deLaMesa.length)} análisis de la mesa`,
          secciones: deLaMesa.map((c) => ({
            titulo: c.nombre,
            filas: c.resumen ?? [],
            lectura: c.metodo,
          })),
          generado: new Date().toLocaleString("es-EC", {
            dateStyle: "long",
            timeStyle: "short",
          }),
          avisos: [],
          fuente: [...new Set(deLaMesa.map((c) => c.origen))].join(" · "),
        });
        setAjustesUsados(ajustesInforme);
        // La leyenda de la lamina sale de esta; los puntos del analisis no se
        // tocan, que aqui no hay ninguno que dibujar.
        setCapaInforme(deLaMesa[0].id);
        setUltimo({ puntos: [], ambito: null, capaId: "" });
        setRecados([]);
        setCalculando(false);
      }, 30);
      return;
    }

    const reg = preparadas.find((c) => c.id === ajustesInforme.registros);
    if (!reg) return;
    setCalculando(true);
    setError(null);
    setTimeout(() => {
      const campo = ajustesInforme.campo || null;
      const puntos = puntosDe(reg, campo);
      if (puntos.length === 0) {
        setError("Esa capa no tiene registros que se puedan ubicar.");
        setCalculando(false);
        return;
      }
      const capaAmbito =
        preparadas.find((c) => c.id === ajustesInforme.ambito) ?? null;
      const piezas = capaAmbito ? piezasDe(capaAmbito) : recuadroDe(puntos);
      if (piezas.length === 0) {
        setError(
          `«${capaAmbito?.nombre}» no trae polígonos para hacer de límite.`,
        );
        setCalculando(false);
        return;
      }
      const capaZonas =
        preparadas.find((c) => c.id === ajustesInforme.zonas) ?? null;

      const nuevas: Capa[] = [];
      let capaPrincipal: string | null = null;

      /*
       * Las dos capas son DEL DIAGNOSTICO GENERAL, asi que cuelgan de el.
       *
       * Sin esa casilla el informe habla de los analisis que ya estan en la
       * mesa, y añadir un conteo por zona y unos puntos calientes que nadie
       * pidio solo ensucia la lista. El mapa de la lamina sale entonces con
       * las capas que el usuario tenga encendidas, que es lo coherente: es su
       * estudio.
       */
      if (ajustesInforme.bateria && capaZonas) {
        const h = HERRAMIENTAS.find((x) => x.clave === "agregar-puntos")!;
        const r = h.correr({
          capa: reg,
          capas: preparadas,
          valores: {
            ...valoresIniciales("agregar-puntos"),
            zonas: capaZonas.id,
            estadistico: "cuenta",
            campo: campo ?? "",
            valor: TODA_LA_CATEGORIA,
          },
        });
        if (!("error" in r)) {
          nuevas.push({ ...r.capa, delInforme: true });
          capaPrincipal = r.capa.id;
        }
      }

      const hs = HERRAMIENTAS.find((x) => x.clave === "hotspot")!;
      const rh = ajustesInforme.bateria ? hs.correr({
        capa: reg,
        capas: preparadas,
        valores: {
          ...valoresIniciales("hotspot"),
          campo: campo ?? "",
          valor: TODA_LA_CATEGORIA,
          ambito: capaAmbito?.id ?? "",
          celda: "150",
        },
      }) : { error: "sin diagnostico general" };
      if (!("error" in rh)) {
        nuevas.push({ ...rh.capa, delInforme: true });
        if (!capaPrincipal) capaPrincipal = rh.capa.id;
      }

      /*
       * EL INFORME RECOGE LO QUE SE ANALIZO, y eso va primero.
       *
       * Antes corria una bateria fija —reparto, desigualdad, patron, centro,
       * cobertura y puntos calientes— sea cual fuera el estudio. Si uno
       * acababa de medir la oferta de salud por habitante o la conectividad
       * de la trama, el informe no decia una palabra de eso: calculaba sus
       * seis cosas con su radio. El analisis tiene que estar enfocado al
       * estudio que se esta haciendo, no al reves.
       *
       * Cada herramienta ya deja en su capa lo que hace falta: `resumen` son
       * sus cifras y `metodo` es como se obtuvieron. Eso ES una seccion de
       * informe, solo que hasta hoy nadie la miraba. Van en el orden de la
       * mesa, asi que arrastrar una capa reordena el informe.
       *
       * Las que creo el propio informe se quedan fuera: sus cifras ya salen
       * en la bateria y se contarian dos veces.
       *
       * La cuenta tiene que ser LA MISMA que enseña el panel en «Lo que va a
       * entrar», porque si no el panel promete una cosa y la lamina trae otra.
       * Por eso sale de `analisisDeLaMesa`, que usan los dos.
       */
      const deLaMesa = analisisDeLaMesa(preparadas);
      const seccionesDeAnalisis = deLaMesa.map((c) => ({
        titulo: c.nombre,
        filas: c.resumen ?? [],
        lectura: c.metodo,
      }));

      /*
       * LA LAMINA NECESITA SABER DE QUE CAPA ES EL MAPA, para su leyenda.
       *
       * Con el diagnostico general puesto es el conteo por zona que el propio
       * informe crea. Sin el no habia ninguna, y la lamina salia con el mapa
       * pintado en cinco azules y sin ninguna clave para leerlos: un
       * coropletas sin leyenda, que es un dibujo y no un dato. La capa del
       * primer analisis es la que encabeza el informe, asi que es la que toca.
       *
       * Va aparte de `capaPrincipal` a proposito. Esa otra manda los PUNTOS
       * del analisis sobre el mapa, y los puntos aqui son los registros de la
       * capa de entrada: apuntarla a un analisis de 166.530 edificaciones
       * llenaria la lamina de ciento sesenta mil puntos encima del coropletas.
       */
      const capaDelMapa = capaPrincipal ?? deLaMesa[0]?.id ?? null;

      const inf = diagnosticar({
        nombreCapa: reg.nombre,
        puntos,
        piezas,
        ambitoDeducido: capaAmbito === null,
        nombreAmbito: capaAmbito?.nombre ?? "el recuadro de los registros",
        zonas: capaZonas
          ? { nombre: capaZonas.nombre, geo: capaZonas.geo }
          : null,
        campo,
        radio: Number.parseFloat(ajustesInforme.radio) || 500,
        general: ajustesInforme.bateria,
      });

      // Las del informe anterior se van; las del usuario se quedan aunque se
      // llamen igual, porque no llevan la marca.
      setCapas((previas) => {
        const resto = previas.filter((c) => !c.delInforme);
        return [...sinChocar(nuevas, resto), ...resto];
      });
      setInforme({
        ...inf,
        secciones: [...seccionesDeAnalisis, ...inf.secciones],
        fuente: reg.origen,
      });
      setAjustesUsados(ajustesInforme);
      setCapaInforme(capaDelMapa);
      setUltimo({ puntos, ambito: null, capaId: capaPrincipal ?? "" });
      setRecados([]);
      setCalculando(false);
    }, 30);
  }, [ajustesInforme, preparadas]);

  const abrirLamina = useCallback(async () => {
    // La foto se resuelve cuando el mapa deja de dibujar; puede tardar un par
    // de segundos si aún están llegando teselas. La lámina se abre igual
    // aunque falle: sin mapa, pero con las cifras y diciendo qué pasó.
    const foto = (await capturaRef.current?.()) ?? null;
    setCaptura(foto);
    setLaminaAbierta(true);
  }, []);

  const quitar = useCallback(
    (id: string) => {
      setCapas((cs) => cs.filter((c) => c.id !== id));
      if (capaId === id) setCapaId(null);
      /*
       * Y si era la zona, deja de serlo.
       *
       * Un identificador de zona que no lleva a ninguna capa no da error: el
       * recorte simplemente desaparece y los analisis pasan a cubrirlo todo
       * sin que nada en pantalla lo diga. Es el mismo fallo que el de la mesa
       * al recuperar, aqui en caliente.
       */
      setZonaId((z) => (z === id ? null : z));
      const limpiar = (v: Record<string, string>) =>
        Object.fromEntries(
          Object.entries(v).map(([k, x]) => [k, x === id ? "" : x]),
        );
      setValoresGuiado(limpiar);
      /*
       * Y de los pasos del flujo.
       *
       * Un paso que apunte a una capa que ya no está se queda sin entrada: es
       * mejor dejarlo vacío —y que el paso lo diga— que guardar un
       * identificador que no lleva a ninguna parte.
       */
      setPasos((ps) =>
        ps.map((x) => ({
          ...x,
          entrada: x.entrada === id ? "" : x.entrada,
          valores: limpiar(x.valores),
        })),
      );
      setAjustesInforme((a) => ({
        ...a,
        registros: a.registros === id ? "" : a.registros,
        zonas: a.zonas === id ? "" : a.zonas,
        ambito: a.ambito === id ? "" : a.ambito,
      }));
      if (ultimo?.capaId === id) setUltimo(null);
      if (capaInforme === id) setCapaInforme(null);
    },
    [capaId, ultimo, capaInforme],
  );

  const encuadrar = useCallback(
    (id: string) => {
      const c = capas.find((x) => x.id === id);
      if (!c) return;
      const caja = cajaDeCapa(c);
      if (caja) setEncuadre([...caja] as [number, number, number, number]);
    },
    [capas],
  );

  /** De qué catálogo vuelve a salir una capa apuntada en la mesa. */
  const traerDeCatalogo = useCallback(
    (tipo: "ejemplo" | "municipio", archivo: string) =>
      tipo === "ejemplo" ? traerDelEjemplo(archivo) : traerPorArchivo(archivo),
    [],
  );

  /*
   * Al entrar se mira si quedó una mesa de la última vez, pero no se restaura
   * sola: se ofrece. Volver y encontrarse quince capas que uno no acaba de
   * cargar desconcierta más de lo que ayuda, y recuperar puede tardar si hay
   * que volver a traer el catastro.
   */
  useEffect(() => {
    void traerMesa(MESA_ACTUAL).then((m) => {
      if (m && m.capas.length > 0) setOfrecida(m);
    });
  }, []);

  const recuperarMesa = useCallback(async () => {
    if (!ofrecida) return;
    setRecuperando(true);
    const { capas: suyas, fallos } = await reconstruir(
      ofrecida,
      traerDeCatalogo,
    );
    setCapas(suyas);
    setMapaBase(ofrecida.mapaBase);
    /*
     * El flujo vuelve; cómo quedó al correr, no.
     *
     * Las marchas se quedan vacías a propósito: dicen cómo fue la última
     * carrera, y esa carrera fue sobre los datos de entonces. Que el paso
     * aparezca sin estado obliga a volver a correrlo, que es lo correcto.
     */
    setPasos(ofrecida.pasos ?? []);

    /*
     * La zona vuelve solo si su capa volvio, y si no se DICE.
     *
     * La capa que hacia de zona puede no haberse podido traer del catalogo.
     * Dejando el identificador apuntando al vacio, el recorte desaparece sin
     * mas: los analisis pasan a mirar el territorio entero y en pantalla no
     * hay nada que lo explique. Es el mismo fallo que ya costo una vez, y la
     * unica diferencia es que ahora no se queja nadie.
     */
    const zona = ofrecida.zonaId ?? null;
    const sigue = zona ? suyas.some((c) => c.id === zona) : true;
    setZonaId(sigue ? zona : null);
    setMarchas([]);
    const guardado = MODOS_VIEJOS[ofrecida.modo] ?? ofrecida.modo;
    if (
      guardado === "mirar" ||
      guardado === "analizar" ||
      guardado === "contar"
    ) {
      setModo(guardado);
    }
    const caja = suyas[0] ? cajaDeCapa(suyas[0]) : null;
    if (caja) setEncuadre(caja);
    setRecados([
      { texto: `Mesa recuperada: ${numero(suyas.length)} capas.`, mal: false },
      ...(sigue
        ? []
        : [
            {
              texto:
                "La capa que hacía de zona no volvió, así que el recorte se quitó: lo que se analice ahora cubre todo.",
              mal: true,
            },
          ]),
      ...fallos.map((f) => ({ texto: f, mal: true })),
    ]);
    setOfrecida(null);
    setRecuperando(false);
  }, [ofrecida, traerDeCatalogo]);

  /*
   * La mesa se guarda sola, un segundo y medio después del último cambio.
   *
   * Sin esa espera, cargar cuatro capas seguidas escribiría cuatro veces una
   * mesa que crece con cada una. Y no se guarda mientras hay una mesa ofrecida
   * sin responder, para no pisar lo que se está a punto de recuperar.
   */
  useEffect(() => {
    if (ofrecida || recuperando) return;
    if (capas.length === 0) return;
    const reloj = setTimeout(() => {
      void guardarMesa(MESA_ACTUAL, capas, mapaBase, modo, pasos, zonaId)
        .then(setMesaGuardada)
        .catch(() =>
          setRecados((previos) => [
            ...previos,
            {
              texto: "No se pudo guardar la mesa: el navegador no dio espacio.",
              mal: true,
            },
          ]),
        );
    }, 1500);
    return () => clearTimeout(reloj);
  }, [capas, mapaBase, modo, pasos, zonaId, ofrecida, recuperando]);

  const olvidar = useCallback(async () => {
    await olvidarMesa(MESA_ACTUAL);
    setMesaGuardada(null);
    setRecados([
      {
        texto: "Mesa olvidada. Lo que hay en pantalla sigue aquí.",
        mal: false,
      },
    ]);
  }, []);

  /* ── Base institucional ─────────────────────────────────────────────── */

  useEffect(() => {
    void listarConexiones().then(setConexiones);
  }, []);

  const conexion = useMemo(
    () =>
      conexiones.find((x) => x.nombre === conexionElegida) ??
      CONEXIONES_SUGERIDAS.find((x) => x.nombre === conexionElegida) ??
      null,
    [conexiones, conexionElegida],
  );
  /** La dirección de la conexión elegida, que es lo que se llama de verdad. */
  const baseUrl = useMemo(() => (conexion ? urlDe(conexion) : ""), [conexion]);
  const cabeceras = useMemo(
    () => cabeceraDe(conexion?.usuario ?? "", claveServicio),
    [conexion, claveServicio],
  );

  const guardarLaConexion = useCallback(
    async (c: Omit<Conexion, "guardadaEn">) => {
      const entera = await guardarConexion(c);
      setConexiones(await listarConexiones());
      setConexionElegida(entera.nombre);
      setColecciones([]);
      setErrorBase(null);
    },
    [],
  );

  const olvidarLaConexion = useCallback(
    async (nombre: string) => {
      await olvidarConexion(nombre);
      setConexiones(await listarConexiones());
      if (conexionElegida === nombre) {
        setConexionElegida("");
        setColecciones([]);
      }
    },
    [conexionElegida],
  );

  const conectarBase = useCallback(async () => {
    if (!baseUrl) return;
    setConectando(true);
    setErrorBase(null);
    setAvanceBase(null);
    try {
      const lista = await listarColecciones(baseUrl, cabeceras);
      setColecciones(lista);
      if (lista.length === 0)
        setErrorBase("El servicio respondió, pero no publica ninguna tabla.");
    } catch (e) {
      setColecciones([]);
      setErrorBase(explicarFallo(e, baseUrl));
    }
    setConectando(false);
  }, [baseUrl, cabeceras]);

  const traerDeBase = useCallback(
    async (c: Coleccion) => {
      setTrayendo(c.id);
      setErrorBase(null);
      try {
        const {
          capa: nueva,
          cortada,
          total,
          sinGeometria,
          ilegibles,
        } = await traerColeccion(
          baseUrl,
          c,
          (traidos, cuantos) =>
            setAvanceBase(
              `${c.titulo}: ${numero(traidos)}${cuantos ? ` de ${numero(cuantos)}` : ""} registros…`,
            ),
          cabeceras,
        );
        recibir([nueva]);
        setAvanceBase(null);
        // Se añade, no se reemplaza: `recibir` puede haber dejado su propio
        // aviso —una geometría mal ubicada, por ejemplo— y reemplazar lo
        // borraba justo cuando hacía falta leerlo.
        setRecados((previos) => [
          ...previos,
          {
            texto: cortada
              ? `${nueva.nombre}: se trajeron los primeros ${numero(nueva.geo.features.length)}${total ? ` de ${numero(total)}` : ""} registros; la tabla tiene más. El tope está puesto para que el navegador aguante.`
              : // Las filas sin geometría se descartan al dibujar. Decirlo:
                // una capa que calla lo que se dejó por el camino es
                // exactamente lo que hacía que los ejes viales salieran a
                // medias sin que nada avisara.
                `${nueva.nombre}: ${numero(nueva.geo.features.length)} registros de la base.` +
                (sinGeometria > 0
                  ? ` ${numero(sinGeometria)} ${sinGeometria === 1 ? "fila venía" : "filas venían"} sin geometría y no se ${sinGeometria === 1 ? "dibuja" : "dibujan"}.`
                  : "") +
                // Y las que el servicio no supo entregar: la capa llega
                // completa menos esas, y conviene saber cuántas son.
                (ilegibles > 0
                  ? ` ${numero(ilegibles)} ${ilegibles === 1 ? "fila tiene" : "filas tienen"} una geometría que el servicio no pudo entregar y ${ilegibles === 1 ? "quedó" : "quedaron"} fuera.`
                  : ""),
            mal: false,
          },
        ]);
      } catch (e) {
        setAvanceBase(null);
        setErrorBase(explicarFallo(e, baseUrl));
      }
      setTrayendo(null);
    },
    [baseUrl, cabeceras, recibir],
  );


  /*
   * Los registros del último cálculo SIGUEN A SU CAPA.
   *
   * Se dibujaban siempre, sin depender de nada, y eso dejaba el mapa con
   * mil puntos encendidos después de apagar todas las capas: no había manera
   * de quitarlos, porque no eran una capa y no tenían interruptor. Que algo
   * se pinte sobre el mapa y no se pueda apagar es un fallo aunque lo que
   * pinte sea correcto.
   *
   * Siguen estando a la vista por lo de siempre —un resultado sin los
   * registros con los que se calculó no se puede discutir con nadie—, pero
   * ahora se van con el resultado al que pertenecen: si su capa está apagada
   * o ya no está en la mesa, no hay nada que acompañar.
   */
  const puntos = useMemo(() => {
    if (!ultimo) return [];
    const suya = capas.find((c) => c.id === ultimo.capaId);
    return suya && suya.visible !== false ? ultimo.puntos : [];
  }, [ultimo, capas]);

  /** Una de las tres puertas, en la cabecera. */
  const puerta = (clave: Modo, rotulo: string, nota: string) => (
    <button
      type="button"
      onClick={() => {
        setModo(clave);
        setError(null);
      }}
      title={nota}
      className={`rounded px-3 py-1 text-sm ${
        modo === clave
          ? "bg-[var(--gr-azul-500)] font-semibold text-white"
          : "text-[var(--gr-tinta-2)] hover:bg-[var(--gr-azul-100)]"
      }`}
    >
      {rotulo}
    </button>
  );

  /** Por dónde se entra dentro de Analizar. */
  const sub = (clave: SubModo, rotulo: string) => (
    <button
      type="button"
      onClick={() => {
        setSubModo(clave);
        setError(null);
      }}
      className={`flex-1 rounded px-2 py-1.5 text-sm ${
        subModo === clave
          ? "bg-[var(--gr-azul-500)] font-semibold text-white"
          : "text-[var(--gr-tinta-2)] hover:bg-[var(--gr-azul-100)]"
      }`}
    >
      {rotulo}
    </button>
  );

  /**
   * El nuevo orden de la lista, que es el del dibujo.
   *
   * No es una preferencia de presentación: el mapa dibuja la lista al revés,
   * así que la primera capa queda encima. Arrastrar una capa a lo alto de la
   * lista es la única forma de sacarla de debajo de otra, y antes no había
   * ninguna.
   */
  const reordenar = useCallback((ids: string[]) => {
    setCapas((cs) => {
      const por = new Map(cs.map((c) => [c.id, c]));
      const puestas = ids
        .map((id) => por.get(id))
        .filter((c): c is Capa => !!c);
      // Lo que no venga en la lista se queda al final, por si llega una capa
      // nueva entre que se empieza a arrastrar y se suelta.
      const faltan = cs.filter((c) => !ids.includes(c.id));
      return [...puestas, ...faltan];
    });
  }, []);

  /**
   * Mete una capa en una carpeta, o la saca.
   *
   * Y la MUEVE junto a las suyas. Los grupos son tramos seguidos de la lista,
   * no un árbol: si la capa se quedara donde está, el mismo nombre de grupo
   * aparecería dos veces con otras capas en medio, y serían dos carpetas con
   * el mismo rótulo. Al entrar se coloca al final de las que ya están.
   */
  const agrupar = useCallback((id: string, grupo: string | null) => {
    setCapas((cs) => {
      const capa = cs.find((c) => c.id === id);
      if (!capa) return cs;
      const movida = { ...capa, grupo: grupo ?? undefined };
      const resto = cs.filter((c) => c.id !== id);
      if (!grupo) return [...resto, movida];
      const ultima = resto.map((c) => c.grupo === grupo).lastIndexOf(true);
      if (ultima === -1) return [...resto, movida];
      return [
        ...resto.slice(0, ultima + 1),
        movida,
        ...resto.slice(ultima + 1),
      ];
    });
  }, []);

  /*
   * CONTAR LLEGA RELLENO, NO EN BLANCO.
   *
   * El informe pedia las capas otra vez: la de registros, la de zonas y la
   * del limite, con sus tres desplegables en «Elige la capa...». Pero esas
   * capas ya estaban elegidas —se acaba de analizar con ellas— y volver a
   * decirlas se siente como empezar otro geoproceso en vez de contar lo que
   * ya se hizo.
   *
   * Se propone a partir de lo que el usuario YA señalo, en este orden: lo que
   * puso en la frase del asistente, la capa que marco como zona, y si no hay
   * ninguna de las dos, la unica candidata que encaje por su forma. Lo que no
   * se hace es inventarse una eleccion cuando hay varias igual de buenas: ahi
   * el hueco se queda vacio y lo decide quien escribe el informe.
   *
   * El limite importa mas que los otros dos: sin el, la superficie de
   * referencia sale inflada y eso empuja el patron hacia «agrupado» y la
   * cobertura hacia abajo. El propio panel lo avisa en amarillo; mejor que no
   * haga falta el aviso.
   */
  useEffect(() => {
    if (informeTocado) return;
    const propias = capas.filter((c) => !c.derivada);
    const unica = (formas: Capa["forma"][]) => {
      const sirven = propias.filter((c) => formas.includes(c.forma));
      return sirven.length === 1 ? sirven[0].id : "";
    };
    const existe = (id: string) => (capas.some((c) => c.id === id) ? id : "");

    /*
     * Con varias capas de areas, LA MAS FINA REPARTE Y LA MAS GRUESA ACOTA.
     *
     * No es un desempate cualquiera: es lo que significan las dos casillas.
     * El reparto quiere el corte mas fino que haya —212 barrios dicen mas que
     * 18 plataformas— y el limite quiere el contorno que las contiene a
     * todas, que es el de menos piezas. Con las capas de Riobamba sale
     * exactamente lo que elegiria uno a mano: reparto por barrios, limite por
     * plataformas.
     *
     * Si solo hay una capa de areas, hace las dos cosas: es a la vez el
     * reparto y el contorno, que es lo correcto cuando no hay otra.
     */
    const areas = propias
      .filter((c) => c.forma === "poligono" || c.forma === "mixta")
      .sort((a, b) => b.geo.features.length - a.geo.features.length);

    const registros =
      existe(valoresGuiado.entrada ?? "") || unica(["punto"]);
    const zonas =
      existe(valoresGuiado.zonas ?? "") ||
      existe(zonaId ?? "") ||
      areas[0]?.id ||
      "";
    const limite =
      capas.find((c) => /l[ií]mite/i.test(c.nombre))?.id ??
      areas[areas.length - 1]?.id ??
      "";

    /*
     * MIENTRAS NADIE TOQUE, LA PROPUESTA MANDA SOBRE LA ANTERIOR.
     *
     * Al principio solo rellenaba huecos vacios, y eso dejaba una propuesta
     * peor congelada: con el ejemplo cargado proponia Plataformas de limite
     * —la capa de areas con menos piezas— y al traer despues el Limite urbano
     * del catalogo, que es el limite de verdad y se reconoce por el nombre,
     * el ambito se quedaba en Plataformas porque ya no estaba vacio. Son 167
     * hectareas de diferencia y mueven la densidad del informe.
     *
     * Una propuesta que no mejora cuando llega un dato mejor no es una
     * propuesta, es una decision tomada a espaldas de quien firma el informe.
     * Lo calculado gana, salvo que salga vacio: ahi se respeta lo que hubiera,
     * porque borrar una eleccion nunca es una mejora.
     */
    /*
     * La bateria se ofrece solo si no hay nada mas que contar.
     *
     * Con analisis en la mesa, el informe ya tiene de que hablar y las seis
     * medidas fijas son relleno —y arrastran un radio de cobertura que nadie
     * pidio—. Sin analisis, son lo unico que hay y entonces si valen.
     */
    const hayAnalisis = analisisDeLaMesa(capas).length > 0;

    setAjustesInforme((a) => {
      const nuevo = {
        ...a,
        registros: registros || a.registros,
        zonas: zonas || a.zonas,
        ambito: limite || a.ambito,
        bateria: !hayAnalisis,
      };
      const igual =
        nuevo.registros === a.registros &&
        nuevo.zonas === a.zonas &&
        nuevo.ambito === a.ambito &&
        nuevo.bateria === a.bateria;
      return igual ? a : nuevo;
    });
  }, [capas, zonaId, valoresGuiado, informeTocado]);

  /**
   * Si el informe de abajo ya no corresponde a lo que dice el formulario.
   *
   * Pasa en cuanto se cambia un desplegable despues de armarlo, y con el
   * armado automatico pasa mas: uno entra, lo lee, y luego trae el limite
   * urbano. Las cifras se quedan quietas y nada avisa de que son de antes.
   */
  const informeDesfasado =
    informe !== null &&
    ajustesUsados !== null &&
    (ajustesUsados.registros !== ajustesInforme.registros ||
      ajustesUsados.zonas !== ajustesInforme.zonas ||
      ajustesUsados.ambito !== ajustesInforme.ambito ||
      ajustesUsados.campo !== ajustesInforme.campo ||
      ajustesUsados.radio !== ajustesInforme.radio ||
      ajustesUsados.bateria !== ajustesInforme.bateria);

  /** Un botón del riel: solo icono, con el nombre en el título. */
  const riel = (
    titulo: string,
    icono: string,
    alPulsar: () => void,
    activo: boolean,
  ) => (
    <button
      type="button"
      onClick={alPulsar}
      title={titulo}
      aria-label={titulo}
      className={`flex h-8 w-8 items-center justify-center rounded text-[15px] leading-none ${
        activo
          ? "bg-[var(--gr-azul-500)] text-white"
          : "text-[var(--gr-tinta-2)] hover:bg-[var(--gr-azul-100)]"
      }`}
    >
      {icono}
    </button>
  );

  /**
   * Encuadra todo lo que hay cargado, no solo una capa.
   *
   * `cajaDeCapa` da la de una; aquí se unen las de todas las visibles. Con el
   * mapa a sangre esto hace más falta que antes: el encuadre que trae una
   * capa recién traída deja fuera lo que ya estaba.
   */
  const encuadrarTodo = useCallback(() => {
    const cajas = capas
      .filter((c) => c.visible !== false)
      .map((c) => cajaDeCapa(c))
      .filter((c): c is [number, number, number, number] => !!c);
    if (cajas.length === 0) return;
    setEncuadre([
      Math.min(...cajas.map((c) => c[0])),
      Math.min(...cajas.map((c) => c[1])),
      Math.max(...cajas.map((c) => c[2])),
      Math.max(...cajas.map((c) => c[3])),
    ]);
  }, [capas]);

  return (
    <>
      <div className="app-principal flex h-screen flex-col bg-[var(--gr-fondo)] text-[var(--gr-tinta)]">
        <header className="flex items-baseline gap-3 border-b border-[var(--gr-linea)] bg-[var(--gr-superficie)] px-4 py-2">
          <h1 className="text-lg font-bold tracking-tight text-[var(--gr-azul-texto)]">
            CHASKI
          </h1>
          {/*
            Prototipo, y dicho donde se ve.

            Esto se publica para que se pueda probar y opinar, no para que
            nadie saque de aquí una cifra oficial sin revisarla. Decirlo en la
            cabecera cuesta nada y evita el malentendido.
          */}
          <span className="rounded border border-[var(--gr-aviso)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--gr-aviso)]">
            Prototipo
          </span>
          <p className="hidden text-xs text-[var(--gr-tinta-3)] lg:block">
            Territorio de Riobamba · GADM Riobamba
          </p>
          {/*
            Las tres puertas van arriba, no dentro del panel.

            Ahí es donde se ve que la aplicación es una sola: el mapa y la
            lista de capas son los mismos en los tres modos, y cambiar de modo
            no pierde nada de lo que haya en pantalla.
          */}
          <nav className="ml-auto flex gap-1 rounded-md border border-[var(--gr-linea)] p-0.5">
            {puerta("mirar", "Preparar", "Traer capas, filtrarlas y acotar")}
            {puerta("analizar", "Analizar", "Cruzar y medir lo preparado")}
            {puerta("contar", "Contar", "El informe y la lámina")}
          </nav>
        </header>

        {/*
          EL MAPA OCUPA TODA LA VENTANA Y LO DEMÁS FLOTA ENCIMA.

          Antes el mapa vivía en la mitad derecha, detrás de una columna opaca
          que le robaba un tercio de ancho fijo lo necesitara o no. Es la
          disposición de GOAT y no es un capricho suyo: en un programa de
          territorio, lo que se mira es el mapa, y todo lo demás es aparato
          para interrogarlo. Encajonarlo dice lo contrario.

          A cambio hay que poder apartar el panel, porque ahora sí tapa. De
          eso se encarga `panelAbierto` y el primer botón del riel.
        */}
        <div className="relative min-h-0 flex-1">
          <aside
            className={`absolute left-3 top-3 z-20 flex max-h-[calc(100%-1.5rem)] w-[23rem] flex-col gap-4 overflow-y-auto rounded-lg border border-[var(--gr-linea)] bg-[var(--gr-fondo)] p-3 shadow-2xl transition-[opacity,transform] ${
              panelAbierto
                ? "opacity-100"
                : "pointer-events-none -translate-x-4 opacity-0"
            }`}
          >
            {/*
              La mesa de la última vez, ofrecida y no impuesta.

              Va antes que nada porque es lo primero que hay que decidir al
              entrar: seguir donde se quedó o empezar limpio. Restaurarla sola
              desconcierta más de lo que ayuda.
            */}
            {ofrecida && (
              <div className="space-y-2 rounded-md border border-[var(--gr-azul-500)] bg-[var(--gr-azul-100)] p-2">
                <p className="text-sm font-semibold text-[var(--gr-tinta)]">
                  Tienes una mesa de la última vez
                </p>
                <p className="text-[11px] leading-snug text-[var(--gr-tinta-2)]">
                  {numero(ofrecida.capas.length)}{" "}
                  {ofrecida.capas.length === 1 ? "capa" : "capas"}, guardada{" "}
                  {cuandoLegible(ofrecida.guardadaEn)}
                  {ofrecida.bytes > 0 && ` · ${pesoLegible(ofrecida.bytes)}`}.
                  Las capas del municipio se vuelven a traer del visor.
                </p>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => void recuperarMesa()}
                    disabled={recuperando}
                    className="flex-1 rounded bg-[var(--gr-azul-500)] px-2 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {recuperando ? "Recuperando…" : "Seguir donde quedé"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOfrecida(null)}
                    className="rounded border border-[var(--gr-linea-fuerte)] px-2 py-1.5 text-sm text-[var(--gr-tinta-2)]"
                  >
                    Empezar limpio
                  </button>
                </div>
              </div>
            )}

            <PanelCapas
              capas={capas}
              cargando={cargando}
              reciente={ultimo?.capaId ?? null}
              onArchivos={leer}
              onEjemplo={ejemplo}
              onMunicipio={municipio}
              onVisible={(id) =>
                setCapas((cs) =>
                  cs.map((c) =>
                    c.id === id ? { ...c, visible: !c.visible } : c,
                  ),
                )
              }
              onQuitar={quitar}
              onEncuadrar={encuadrar}
              onFiltrar={(id, filtro) =>
                setCapas((cs) =>
                  cs.map((c) =>
                    c.id === id ? { ...c, filtro: filtro ?? undefined } : c,
                  ),
                )
              }
              onEstilo={(id, tema) =>
                setCapas((cs) =>
                  cs.map((c) =>
                    c.id === id ? { ...c, tema: tema ?? undefined } : c,
                  ),
                )
              }
              onColor={(id, color) =>
                setCapas((cs) =>
                  cs.map((c) =>
                    c.id === id
                      ? {
                          ...c,
                          color,
                          /*
                           * Tocar el color deja constancia en `trazo`.
                           *
                           * `trazo` es lo que distingue «esta capa la pinto
                           * el usuario» de «esta capa lleva el color que le
                           * toco al cargarla», y de eso depende que el telon
                           * de Mirar obedezca. Sin esto, cambiar solo el
                           * color no hacia nada ahi: lo que el usuario hace
                           * tiene que notarse, y si no se nota es un fallo
                           * aunque el dato este bien.
                           */
                          trazo: c.trazo ?? {
                            grosor: 1,
                            opacidad: c.tema ? 0.62 : 0.18,
                          },
                        }
                      : c,
                  ),
                )
              }
              onTrazo={(id, trazo) =>
                setCapas((cs) =>
                  cs.map((c) => (c.id === id ? { ...c, trazo } : c)),
                )
              }
              zonaId={zonaId}
              onZona={setZonaId}
              onOrden={reordenar}
              onGrupo={agrupar}
              compacto={modo !== "mirar"}
              base={
                <PanelBase
                  conexiones={conexiones}
                  elegida={conexionElegida}
                  onElegir={(n) => {
                    setConexionElegida(n);
                    setColecciones([]);
                    setErrorBase(null);
                    setClaveServicio("");
                  }}
                  onGuardar={(c) => void guardarLaConexion(c)}
                  onOlvidar={(n) => void olvidarLaConexion(n)}
                  colecciones={colecciones}
                  conectando={conectando}
                  trayendo={trayendo}
                  avance={avanceBase}
                  error={errorBase}
                  onConectar={() => void conectarBase()}
                  onTraer={(c) => void traerDeBase(c)}
                  clave={claveServicio}
                  onClave={setClaveServicio}
                />
              }
            />

            {mesaGuardada && !ofrecida && capas.length > 0 && (
              <p className="flex flex-wrap items-baseline gap-x-2 text-[11px] leading-snug text-[var(--gr-tinta-3)]">
                <span>
                  Mesa guardada {cuandoLegible(mesaGuardada.guardadaEn)}
                  {mesaGuardada.bytes > 0 &&
                    ` · ${pesoLegible(mesaGuardada.bytes)}`}
                  , en este navegador.
                </span>
                <button
                  type="button"
                  onClick={() => void olvidar()}
                  className="underline decoration-dotted hover:text-[var(--gr-error)]"
                >
                  Olvidarla
                </button>
              </p>
            )}

            {recados.length > 0 && (
              <ul className="space-y-1">
                {recados.map((r, i) => (
                  <li
                    key={i}
                    className={`rounded border px-2 py-1 text-[11px] leading-snug ${
                      r.mal
                        ? "border-[var(--gr-error)] text-[var(--gr-error)]"
                        : "border-[var(--gr-linea)] text-[var(--gr-tinta-2)]"
                    }`}
                  >
                    {r.texto}
                  </li>
                ))}
              </ul>
            )}

            {/*
              EN ANALIZAR Y EN CONTAR, ESTO VA ARRIBA.
              
              La columna se lee en orden, y el panel del modo estaba al final:
              para analizar habia que pasar de largo la zona de soltar
              archivos, el catalogo del municipio, las bases de datos y la
              lista entera de capas. Con siete capas en la mesa eso es media
              pantalla de desplazamiento cada vez que se vuelve de mirar el
              mapa.
              
              Se mueve con el orden del flex y no cambiando el JSX de sitio:
              el contenido es el mismo y asi no hay dos arboles que mantener
              iguales. En Preparar se queda donde estaba, al final, porque ahi
              lo primero es traer las capas.
            */}
            <div
              className={
                modo === "mirar"
                  ? "border-t border-[var(--gr-linea)] pt-3"
                  : "order-first"
              }
            >
              {modo === "analizar" && (
                <>
                  <div className="mb-2 flex gap-1 rounded-md border border-[var(--gr-linea)] bg-[var(--gr-superficie)] p-1">
                    {sub("preguntas", "Asistente")}
                    {sub("herramientas", "Herramientas")}
                  </div>
                  {subModo === "preguntas" ? (
                    <PanelGuiado
                      capas={capas}
                      receta={receta}
                      onSugerencia={elegirSugerencia}
                      valores={valoresGuiado}
                      onValores={setValoresGuiado}
                      calculando={calculando}
                      onCorrer={correrReceta}
                      error={error}
                    />
                  ) : (
                    <PanelFlujo
                      capas={capas}
                      pasos={pasos}
                      onPasos={setPasos}
                      marchas={marchas}
                      corriendo={calculando}
                      onCorrer={correrElFlujo}
                      onGuardar={guardarDeFlujo}
                      onConstructor={() => setConstructorAbierto(true)}
                    />
                  )}
                </>
              )}

              {modo === "contar" && (
                <>
                  <PanelInforme
                    capas={capas}
                    ajustes={ajustesInforme}
                    onAjustes={(a) => {
                      setInformeTocado(true);
                      setAjustesInforme(a);
                    }}
                    calculando={calculando}
                    onCorrer={correrInforme}
                    hayInforme={informe !== null}
                    desfasado={informeDesfasado}
                    onLamina={abrirLamina}
                    error={error}
                  />
                  {informe && (
                    <div className="mt-3 space-y-2 border-t border-[var(--gr-linea)] pt-3">
                      {informe.avisos.map((a) => (
                        <p
                          key={a}
                          className="rounded border border-[var(--gr-aviso)] px-2 py-1 text-[11px] leading-snug text-[var(--gr-aviso)]"
                        >
                          {a}
                        </p>
                      ))}
                      {informe.secciones.map((s, i) => (
                        <div key={`${i}-${s.titulo}`}>
                          <h3 className="text-xs font-bold text-[var(--gr-tinta)]">
                            {s.titulo}
                          </h3>
                          <table className="w-full text-xs">
                            <tbody>
                              {s.filas.map((f) => (
                                <tr key={f.etiqueta} className="align-top">
                                  <th className="py-0.5 pr-2 text-left font-normal text-[var(--gr-tinta-3)]">
                                    {f.etiqueta}
                                  </th>
                                  <td className="py-0.5 text-right font-semibold text-[var(--gr-tinta)]">
                                    {f.valor}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {s.lectura && (
                            <p className="mt-0.5 text-[11px] leading-snug text-[var(--gr-tinta-3)]">
                              {s.lectura}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </aside>

          {/*
            El mapa y, debajo, el constructor.
            Se despliega sobre el mapa en vez de abrirse en otra pantalla:
            el modelo habla de unas capas que están ahí detrás, y cambiar de
            pantalla para armarlo obliga a recordar lo que se acaba de ver.
          */}
          {/*
            El riel de iconos, pegado al borde del panel como en GOAT.

            Las tres cosas que hace son cosas que CHASKI ya sabía hacer y que
            estaban enterradas a distinta profundidad. No hay ningún botón de
            adorno: un riel con iconos que no llevan a nada es peor que no
            tener riel.
          */}
          <div className="absolute top-3 z-30 flex flex-col gap-1 rounded-lg border border-[var(--gr-linea)] bg-[var(--gr-superficie)] p-1 shadow-xl"
            style={{ left: panelAbierto ? "24.5rem" : "0.75rem" }}
          >
            {riel(
              panelAbierto ? "Ocultar el panel" : "Mostrar el panel",
              panelAbierto ? "◧" : "▣",
              () => setPanelAbierto((v) => !v),
              false,
            )}
            {riel(
              "Herramientas",
              "⚒",
              () => {
                setModo("analizar");
                setSubModo("herramientas");
              },
              modo === "analizar" && subModo === "herramientas",
            )}
            {riel("Encuadrar todo lo cargado", "⤢", encuadrarTodo, false)}
          </div>

          <main className="absolute inset-0 flex flex-col">
            <div className="min-h-0 flex-1">
              <Mapa
                capas={preparadas}
                puntos={puntos}
                ambito={puntos.length > 0 ? (ultimo?.ambito ?? null) : null}
                mapaBase={mapaBase}
                onMapaBase={setMapaBase}
                encuadre={encuadre}
                capturaRef={capturaRef}
              />
            </div>
            <Constructor
              abierto={constructorAbierto}
              onCerrar={() => setConstructorAbierto(false)}
              capas={capas}
              pasos={pasos}
              onPasos={setPasos}
              marchas={marchas}
              corriendo={calculando}
              onCorrer={correrElFlujo}
              onGuardar={guardarDeFlujo}
            />
          </main>
        </div>
      </div>

      {laminaAbierta && informe && (
        <Lamina
          informe={informe}
          captura={captura}
          capa={capas.find((c) => c.id === capaInforme) ?? null}
          fuente={`Fuente: ${informe.fuente ?? "capa cargada en CHASKI"}`}
          onCerrar={() => setLaminaAbierta(false)}
        />
      )}
    </>
  );
}
