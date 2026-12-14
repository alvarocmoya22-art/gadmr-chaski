/**
 * Geoanálisis: resumir información sobre zonas y encontrar patrones.
 *
 * Es el grupo que más se usa en una municipalidad, porque casi toda pregunta
 * de gestión acaba siendo «cuánto de esto hay en cada uno de aquellos».
 *
 * Los puntos calientes no vienen de GOAT —no los trae— sino del visor de
 * territorio, y se quedan aquí porque responden la pregunta contraria y
 * igual de frecuente: no cuánto hay en cada zona, sino dónde se amontona sin
 * que ninguna zona lo explique.
 */
import { poligonosDe } from '../geo'
import { aMulti, intersecar, planoDe, unir, type Multi } from '../geoproceso'
import { planoDe as _planoDe } from '../geoproceso'
import { areaHa, areaM2, cifraLeyenda, longitudM, longitudPorZona, prepararZonas, zonaDe, PALETA_NOMINAL, COLOR_SIN_DATO } from '../medidas'
import { ESTADISTICOS, aNumero, kMedias, necesitaCampo, resumir, type Estadistico } from '../estadistica'
import { CELDAS_HOTSPOT, TODA_LA_CATEGORIA, calcularHotspot } from '../hotspot'
import { piezasDe, puntosDe, recuadroDe } from '../ambito'
import { planoLocal } from '../metrico'
import { RAMPA_GRADUADA } from '../medidas'
import { numero, porcentaje } from '../format'
import { PASOS, comoSeLeyo, leerFecha, periodoDe, type Paso } from '../tiempo'
import {
  CATEGORIA,
  FILTRO,
  capaDe,
  capaDerivada,
  conCalculados,
  numeroDe,
  rasgosFiltrados,
  registrosDe,
  temaEscala,
  tituloDe,
  type Fila,
  type Herramienta,
} from './tipos'
import { cajaDeGeometria, seTocan } from './geoproceso'

/** El control de estadístico y campo, que comparten las agregaciones. */
const AGREGACION = [
  {
    tipo: 'opcion' as const,
    clave: 'estadistico',
    rotulo: 'Calcular',
    opciones: ESTADISTICOS.map((e) => ({ valor: e.clave, rotulo: e.rotulo, nota: e.nota })),
  },
  {
    tipo: 'campo' as const,
    clave: 'campoValor',
    rotulo: 'Del campo',
    opcional: true,
    numerico: true,
    vacio: 'No hace falta para «Cuántos»',
  },
]

/**
 * El color que le toca al periodo número `i` de `total`.
 *
 * Interpola la rampa del sistema para que el tiempo se lea de claro a oscuro
 * sin tener que escribir una paleta por cada número de periodos posible.
 */
function colorDePeriodo(i: number, total: number): string {
  const paso = total <= 1 ? 0 : (i / (total - 1)) * (RAMPA_GRADUADA.length - 1)
  const bajo = Math.floor(paso)
  const alto = Math.min(bajo + 1, RAMPA_GRADUADA.length - 1)
  const f = paso - bajo
  const leer = (hex: string) => [1, 3, 5].map((k) => Number.parseInt(hex.slice(k, k + 2), 16))
  const a = leer(RAMPA_GRADUADA[bajo])
  const b = leer(RAMPA_GRADUADA[alto])
  const mezcla = a.map((x, k) => Math.round(x + (b[k] - x) * f))
  return `#${mezcla.map((x) => x.toString(16).padStart(2, '0')).join('')}`
}

/** El rótulo del estadístico, tal como se llama en la caja de herramientas. */
const rotuloDe = (e: Estadistico): string =>
  ESTADISTICOS.find((x) => x.clave === e)?.rotulo ?? e

/**
 * El nombre de una zona, buscado entre las columnas que suelen traerlo.
 *
 * «La que más: 6,47» obliga a abrir la tabla para saber cuál es. Con el
 * nombre al lado, la cifra del resumen ya se puede leer en voz alta en una
 * reunión, que es para lo que existe el resumen.
 */
function nombreDeZona(props: Record<string, unknown> | null | undefined): string {
  if (!props) return 'sin nombre'
  const vale = (v: unknown) => v !== undefined && v !== null && v !== ''
  for (const clave of ['nombre', 'NOMBRE', 'barrio', 'clave', 'rotulo', 'name', 'numero']) {
    if (vale(props[clave])) return String(props[clave])
  }
  /*
   * Y si no, la primera columna que se LLAME como un nombre o un codigo.
   *
   * La lista cerrada de arriba dejaba «sin nombre» al PIT del PUGS, que
   * identifica sus poligonos con `codigo_pit`. Cada capa municipal nombra su
   * clave a su manera —`cod_barrio`, `codigo_pit`, `nam_pit`— y «la que mas:
   * 11,9 · sin nombre» obliga a abrir la tabla para saber de cual se habla.
   */
  for (const [clave, v] of Object.entries(props)) {
    if (/nombre|nom_|_nom|codigo|cod_|_cod|clave/i.test(clave) && vale(v)) {
      return String(v)
    }
  }
  return 'sin nombre'
}

export const GEOANALISIS: Herramienta[] = [
  {
    clave: 'avance-tiempo',
    categoria: 'geoanalisis',
    nombre: 'Avance en el tiempo',
    nota: 'Cómo fue avanzando mes a mes: cuántos registros en cada periodo y dónde cayeron. Solo aparece si la capa trae una columna de fechas.',
    acepta: ['punto', 'linea', 'poligono', 'mixta'],
    avisoRepresentante: true,
    parametros: [
      {
        tipo: 'campo',
        clave: 'campoFecha',
        rotulo: 'La fecha está en',
        fecha: true,
        nota: 'Solo se ofrecen las columnas que de verdad traen fechas.',
      },
      {
        tipo: 'opcion',
        clave: 'paso',
        rotulo: 'Agrupar por',
        defecto: 'mes',
        opciones: PASOS.map((p) => ({ valor: p.clave, rotulo: p.rotulo })),
      },
      ...FILTRO,
    ],
    correr(ctx) {
      const campoFecha = ctx.valores.campoFecha
      if (!campoFecha) return { error: 'Elige la columna que trae la fecha.' }
      const info = (ctx.capa.fechas ?? []).find((f) => f.campo === campoFecha)
      if (!info) return { error: `«${campoFecha}» no trae fechas que se puedan leer.` }

      const paso = (ctx.valores.paso || 'mes') as Paso
      const elegidos = registrosDe(ctx)
      if (elegidos.length === 0) return { error: 'Con este filtro no entra ningún registro.' }

      const porPeriodo = new Map<number, { rotulo: string; n: number }>()
      const rasgos: GeoJSON.Feature[] = []
      let sinFecha = 0
      for (const p of elegidos) {
        const d = leerFecha(p.props[campoFecha], info.orden)
        if (!d) {
          sinFecha++
          continue
        }
        const periodo = periodoDe(d, paso)
        const ya = porPeriodo.get(periodo.n) ?? { rotulo: periodo.rotulo, n: 0 }
        ya.n += 1
        porPeriodo.set(periodo.n, ya)
        rasgos.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
          properties: conCalculados(p.props, {
            periodo: periodo.rotulo,
            periodo_n: periodo.n,
            fecha_iso: d.toISOString().slice(0, 10),
          }),
        })
      }
      if (rasgos.length === 0) return { error: 'Ningún registro trae una fecha legible.' }

      const orden = [...porPeriodo.entries()].sort((a, b) => a[0] - b[0])
      /*
       * La columna acumulada es la que de verdad se mira en una campaña: el
       * total del mes dice cuánto se hizo, pero el acumulado dice si se va a
       * llegar. Las dos juntas en una sola fila.
       */
      let acumulado = 0
      const resumen: Fila[] = orden.map(([, v]) => {
        acumulado += v.n
        return {
          etiqueta: v.rotulo,
          valor: `${numero(v.n)} · acumulado ${numero(acumulado)}`,
        }
      })
      const mayor = orden.reduce((mejor, x) => (x[1].n > mejor[1].n ? x : mejor), orden[0])
      resumen.unshift({
        etiqueta: 'Periodos con registros',
        valor: `${numero(orden.length)} · el mayor, ${mayor[1].rotulo} con ${numero(mayor[1].n)}`,
      })
      if (sinFecha > 0) {
        resumen.push({ etiqueta: 'Sin fecha legible', valor: numero(sinFecha) })
      }

      const { nombre, origen } = tituloDe(ctx, 'Avance')
      return {
        capa: capaDerivada(nombre, `${origen}, por «${campoFecha}»`, {
          type: 'FeatureCollection',
          features: rasgos,
        }, {
          /*
           * Un color por periodo, con su nombre en la leyenda.
           *
           * Los periodos son categorías ordenadas, no una escala continua: la
           * leyenda tiene que decir «Marzo 2026» y no «de 202.601 a 202.603».
           * Con muchos periodos —días de medio año— la lista no cabe, y ahí sí
           * se usa la escala.
           */
          tema:
            orden.length <= 12
              ? {
                  campo: 'periodo_n',
                  unidad: 'periodo',
                  coincidencias: orden.map(([n, v], i) => ({
                    valor: n,
                    color: colorDePeriodo(i, orden.length),
                    rotulo: `${v.rotulo} · ${numero(v.n)}`,
                  })),
                  notaVacio: 'El color va de lo más antiguo a lo más reciente.',
                }
              : temaEscala(
                  rasgos.map((f) => Number(f.properties?.periodo_n ?? NaN)),
                  'periodo_n',
                  'periodo',
                  'El color va de lo más antiguo a lo más reciente.',
                  'cuenta',
                ),
          resumen,
          metodo: `${numero(rasgos.length)} registros agrupados por ${paso} según la columna «${campoFecha}», de ${info.desde.toISOString().slice(0, 10)} a ${info.hasta.toISOString().slice(0, 10)}. ${comoSeLeyo(info)}${sinFecha > 0 ? ` ${numero(sinFecha)} registros no traen fecha legible y quedaron fuera.` : ''}`,
        }),
        puntos: elegidos,
        aviso: info.seguro
          ? undefined
          : `No se pudo deducir del dato si «${campoFecha}» viene en día/mes o en mes/día: se leyó como día/mes, que es lo de aquí. Si la tabla vino de un sistema en inglés, los periodos salen cambiados.`,
      }
    },
  },
  {
    clave: 'agregar-puntos',
    categoria: 'geoanalisis',
    nombre: 'Agregar puntos',
    nota: 'Resume los registros sobre una capa de zonas: cuántos, o la suma, media, mínimo, máximo o desviación de un campo.',
    acepta: ['punto', 'linea', 'poligono', 'mixta'],
    avisoRepresentante: true,
    parametros: [
      {
        tipo: 'capa',
        clave: 'zonas',
        rotulo: 'Zonas',
        formas: ['poligono', 'mixta'],
        nota: 'La capa de polígonos que reparte: barrios, plataformas, parroquias.',
      },
      ...AGREGACION,
      ...FILTRO,
    ],
    correr(ctx) {
      const capaZonas = capaDe(ctx, 'zonas')
      if (!capaZonas) return { error: 'Elige la capa de zonas que reparte los registros.' }
      const zonas = prepararZonas(capaZonas.geo)
      if (zonas.length === 0) return { error: `«${capaZonas.nombre}» no trae polígonos.` }

      const estadistico = (ctx.valores.estadistico || 'cuenta') as Estadistico
      const campoValor = ctx.valores.campoValor || null
      if (necesitaCampo(estadistico) && !campoValor) {
        return { error: 'Para este cálculo hace falta elegir el campo numérico.' }
      }

      const elegidos = registrosDe(ctx)
      if (elegidos.length === 0) return { error: 'Con este filtro no entra ningún registro.' }

      const porZona = new Map<number, number[]>()
      const cuentaZona = new Map<number, number>()
      let fuera = 0
      for (const p of elegidos) {
        const z = zonaDe(zonas, p.lon, p.lat)
        if (!z) {
          fuera++
          continue
        }
        cuentaZona.set(z.indice, (cuentaZona.get(z.indice) ?? 0) + 1)
        if (campoValor) {
          const v = aNumero(p.props[campoValor])
          if (v !== null) {
            const lista = porZona.get(z.indice) ?? []
            lista.push(v)
            porZona.set(z.indice, lista)
          }
        }
      }

      const campoSalida =
        estadistico === 'cuenta' ? 'registros' : `${estadistico}_${campoValor}`
      const rasgos: GeoJSON.Feature[] = zonas.map((z) => {
        const n = cuentaZona.get(z.indice) ?? 0
        const valores = porZona.get(z.indice) ?? []
        const calculado = estadistico === 'cuenta' ? n : resumir(valores, estadistico)
        const km2 = z.areaM2 / 1e6
        return {
          type: 'Feature',
          geometry: z.geo.geometry,
          properties: conCalculados(z.props, {
            [campoSalida]: calculado === null ? null : +calculado.toFixed(4),
            registros: n,
            area_ha: +(z.areaM2 / 10000).toFixed(2),
            densidad_km2: km2 > 0 ? +(n / km2).toFixed(2) : 0,
          }),
        }
      })

      const conAlgo = rasgos.filter((f) => Number(f.properties?.registros ?? 0) > 0).length
      const mayor = [...rasgos].sort(
        (a, b) => Number(b.properties?.[campoSalida] ?? 0) - Number(a.properties?.[campoSalida] ?? 0),
      )[0]
      /*
       * `numero` REDONDEA A ENTERO, y eso no vale para una medida.
       *
       * Con el estadístico en «cuenta» el valor son registros y el entero es
       * lo correcto. Con una media deja de serlo: una altura media de 6,47 m
       * salía impresa como «6» en el resumen y en el informe, perdiendo
       * justamente la cifra por la que se hizo el cálculo.
       */
      const cifra = (v: number) =>
        estadistico === 'cuenta' ? numero(v) : cifraLeyenda(v)
      const conValor = rasgos
        .map((f) => f.properties?.[campoSalida])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      const resumen: Fila[] = [
        { etiqueta: 'Registros repartidos', valor: numero(elegidos.length - fuera) },
        { etiqueta: 'Zonas con algún registro', valor: `${numero(conAlgo)} de ${numero(zonas.length)}` },
        {
          etiqueta: 'La que más',
          valor: `${cifra(Number(mayor?.properties?.[campoSalida] ?? 0))}${
            mayor ? ` · ${nombreDeZona(mayor.properties)}` : ''
          }`,
        },
      ]
      /*
       * Con una medida, la cifra del conjunto es la primera que se pregunta.
       *
       * «La que más» sin un «de media» al lado no dice si 6,47 m es mucho:
       * hace falta saber que la media de todas las zonas es 4,51 m. Con
       * «cuenta» no se pone, porque el total ya está en «registros
       * repartidos» y la media de registros por zona no la pide nadie.
       */
      if (estadistico !== 'cuenta' && conValor.length > 0) {
        const menor = Math.min(...conValor)
        const mayorV = Math.max(...conValor)
        resumen.push({
          etiqueta: `${rotuloDe(estadistico)} de las zonas`,
          valor: cifra(conValor.reduce((s, v) => s + v, 0) / conValor.length),
        })
        resumen.push({
          etiqueta: 'Entre la menor y la mayor',
          valor: `${cifra(menor)} — ${cifra(mayorV)}`,
        })
      }
      if (fuera > 0) resumen.push({ etiqueta: 'Fuera de toda zona', valor: numero(fuera) })

      const rotuloEstadistico = rotuloDe(estadistico)
      const comoSeLlama =
        estadistico === 'cuenta' ? 'Conteo por zona' : `${rotuloEstadistico} por zona`
      const { nombre, origen } = tituloDe(ctx, comoSeLlama, `en ${capaZonas.nombre}`)
      return {
        capa: capaDerivada(nombre, origen, {
          type: 'FeatureCollection',
          features: rasgos,
        }, {
          tema: temaEscala(
            rasgos.map((f) => Number(f.properties?.[campoSalida] ?? NaN)),
            campoSalida,
            estadistico === 'cuenta' ? 'registros' : (campoValor ?? ''),
            'Sin color: esas zonas no recibieron ningún registro.',
            /*
             * Con «cuenta» el cero es «ninguno» y la rampa azul es la correcta.
             * Con una media o un máximo de un campo cualquiera, el cero es un
             * valor como otro —una altura media de cero metros no es «ninguna
             * altura», es un dato raro que hay que mirar— así que va como
             * índice y sin clase de cero.
             */
            estadistico === 'cuenta' ? 'cuenta' : 'indice',
          ),
          resumen,
          metodo:
            `Cada registro se asigna a la zona que lo contiene` +
            (estadistico === 'cuenta'
              ? '. La densidad usa la superficie de la zona medida sobre el elipsoide WGS84.'
              : `, y de los que caen dentro se calcula ${rotuloEstadistico.toLowerCase()} de «${campoValor}». Las zonas sin ningún registro quedan sin valor, no en cero: no es que midan cero, es que no hay con qué medirlas.`) +
            (fuera > 0
              ? ` ${numero(fuera)} registros cayeron fuera de todas las zonas y no se reparten.`
              : ''),
        }),
        puntos: elegidos,
        aviso:
          fuera > 0
            ? `${numero(fuera)} de ${numero(elegidos.length)} registros caen fuera de todas las zonas.`
            : undefined,
      }
    },
  },

  {
    clave: 'agregar-poligonos',
    categoria: 'geoanalisis',
    nombre: 'Agregar polígonos',
    nota: 'Cuánta superficie de esta capa cae en cada zona, repartiendo las piezas que cruzan el límite. Para el suelo, los usos o la cobertura.',
    acepta: ['poligono', 'mixta'],
    parametros: [
      { tipo: 'capa', clave: 'zonas', rotulo: 'Zonas', formas: ['poligono', 'mixta'] },
      ...FILTRO,
    ],
    correr(ctx) {
      const capaZonas = capaDe(ctx, 'zonas')
      if (!capaZonas) return { error: 'Elige la capa de zonas.' }
      const zonas = prepararZonas(capaZonas.geo)
      if (zonas.length === 0) return { error: `«${capaZonas.nombre}» no trae polígonos.` }
      const rasgos = rasgosFiltrados(ctx).filter((f) => poligonosDe(f.geometry!).length > 0)
      if (rasgos.length === 0) return { error: 'Con este filtro no queda ningún polígono.' }

      const plano = planoDe([...rasgos.map((f) => f.geometry), ...capaZonas.geo.features.map((f) => f.geometry)])
      const haPorZona = new Map<number, number>()
      let fallidas = 0
      for (const f of rasgos) {
        const caja = cajaDeGeometria(f.geometry as GeoJSON.Geometry)
        const a = aMulti(f.geometry)
        for (const z of zonas) {
          if (!seTocan(caja, z.caja)) continue
          const b = z.poligonos.map((poly) => poly.map((an) => an.map((p) => [p[0], p[1]])))
          const r = intersecar(a, b, plano)
          if (!r) {
            fallidas++
            continue
          }
          const g = r.length ? { type: 'MultiPolygon' as const, coordinates: r } : null
          if (!g) continue
          haPorZona.set(z.indice, (haPorZona.get(z.indice) ?? 0) + areaHa(g))
        }
      }

      const salida: GeoJSON.Feature[] = zonas.map((z) => {
        const ha = haPorZona.get(z.indice) ?? 0
        const haZona = z.areaM2 / 10000
        return {
          type: 'Feature',
          geometry: z.geo.geometry,
          properties: conCalculados(z.props, {
            ha_dentro: +ha.toFixed(3),
            area_ha: +haZona.toFixed(2),
            /*
             * Tope en 100: el solape y la zona se miden por separado, así que
             * una zona cubierta entera puede salir en 100,01 por redondeo. Un
             * porcentaje de cobertura mayor que cien solo confunde.
             */
            cobertura_pct: haZona > 0 ? +Math.min(100, (ha / haZona) * 100).toFixed(2) : 0,
          }),
        }
      })

      const total = [...haPorZona.values()].reduce((s, v) => s + v, 0)
      return {
        capa: capaDerivada(
          `Superficie por zona · ${ctx.capa.nombre}`,
          `Superficie de ${ctx.capa.nombre} repartida en ${capaZonas.nombre}`,
          { type: 'FeatureCollection', features: salida },
          {
            tema: temaEscala(
              salida.map((f) => Number(f.properties?.cobertura_pct ?? NaN)),
              'cobertura_pct',
              '% de la zona',
              'Sin color: en esas zonas no hay nada de esta capa.',
              'porcentaje',
            ),
            resumen: [
              { etiqueta: 'Superficie repartida', valor: `${numero(Math.round(total))} ha` },
              {
                etiqueta: 'Zonas con algo',
                valor: `${numero(salida.filter((f) => Number(f.properties?.ha_dentro ?? 0) > 0).length)} de ${numero(zonas.length)}`,
              },
            ],
            metodo: `Cada pieza se interseca con cada zona y se mide el solape, así que una que cruce el límite reparte su superficie entre las dos. El campo cobertura_pct dice qué parte de la zona ocupa.${fallidas > 0 ? ` ${numero(fallidas)} pares con geometría inválida se saltaron.` : ''}`,
          },
        ),
      }
    },
  },

  {
    clave: 'poblacion-alcanzada',
    categoria: 'geoanalisis',
    nombre: 'Población alcanzada',
    nota: 'Cuánta gente queda dentro de una cobertura, repartiendo las piezas que cruzan el límite. Para saber a cuántos alcanza un equipamiento, una isócrona o un radio.',
    acepta: ['poligono', 'mixta'],
    parametros: [
      {
        tipo: 'capa',
        clave: 'cobertura',
        rotulo: 'Cobertura',
        formas: ['poligono', 'mixta'],
        nota: 'El área que alcanza el servicio: una zona de influencia, una isócrona a pie o cualquier capa de áreas.',
      },
      {
        tipo: 'campo',
        clave: 'campoPob',
        rotulo: 'Qué se reparte',
        numerico: true,
        nota: 'La columna con la gente, las viviendas o lo que se quiera repartir. Tiene que ser un total de la pieza, no una densidad ni un porcentaje: esos no se suman.',
      },
      ...FILTRO,
    ],
    correr(ctx) {
      const capaCobertura = capaDe(ctx, 'cobertura')
      if (!capaCobertura) return { error: 'Elige la capa que marca hasta dónde llega la cobertura.' }
      const campoPob = ctx.valores.campoPob
      if (!campoPob) return { error: 'Elige la columna que se reparte, por ejemplo población.' }

      const zonas = prepararZonas(capaCobertura.geo)
      if (zonas.length === 0) return { error: `«${capaCobertura.nombre}» no trae polígonos.` }
      const piezas = rasgosFiltrados(ctx).filter((f) => poligonosDe(f.geometry!).length > 0)
      if (piezas.length === 0) return { error: 'Con este filtro no queda ningún polígono.' }

      const plano = planoDe([
        ...piezas.map((f) => f.geometry),
        ...capaCobertura.geo.features.map((f) => f.geometry),
      ])

      const salida: GeoJSON.Feature[] = []
      let alcanzada = 0
      let total = 0
      let enteras = 0
      let partidas = 0
      let fallidas = 0

      for (const f of piezas) {
        const valor = aNumero((f.properties ?? {})[campoPob])
        const suyaM2 = areaM2(f.geometry as GeoJSON.Geometry)
        const caja = cajaDeGeometria(f.geometry as GeoJSON.Geometry)
        const a = aMulti(f.geometry)

        /*
         * La superficie cubierta se mide contra la UNION de las coberturas,
         * no sumando una por una.
         *
         * Dos isocronas vecinas se pisan casi siempre —la de la escuela y la
         * del parque cubren la misma manzana— y sumando sus solapes esa
         * manzana saldria cubierta al 180 %, con mas gente alcanzada de la
         * que vive en ella. Aqui cada trozo entra una sola vez.
         */
        const trozos: Multi[] = []
        for (const z of zonas) {
          if (!seTocan(caja, z.caja)) continue
          const b = z.poligonos.map((poly) => poly.map((an) => an.map((p) => [p[0], p[1]])))
          const r = intersecar(a, b, plano)
          if (!r) {
            fallidas++
            continue
          }
          if (r.length) trozos.push(r)
        }
        const comoArea = (m: Multi) =>
          ({ type: 'MultiPolygon' as const, coordinates: m }) as GeoJSON.MultiPolygon

        let cubiertaM2 = 0
        if (trozos.length === 1) {
          cubiertaM2 = areaM2(comoArea(trozos[0]))
        } else if (trozos.length > 1) {
          const union = unir(trozos, plano)
          if (union) {
            cubiertaM2 = areaM2(comoArea(union))
          } else {
            // Si la union falla, se queda con el trozo mayor en vez de sumarlos:
            // sumar solapes inventa cobertura, y quedarse corto se nota en el
            // porcentaje. Mejor por debajo que por encima.
            fallidas++
            cubiertaM2 = Math.max(...trozos.map((t) => areaM2(comoArea(t))))
          }
        }

        const frac = suyaM2 > 0 ? Math.min(1, cubiertaM2 / suyaM2) : 0
        // Lo que no trae numero cuenta como cero AQUI, en la suma, y no se
        // escribe como cero en la capa: la pieza sigue diciendo que no tiene
        // dato. Sumar null arruinaria el total; escribirlo afirmaria que no
        // vive nadie.
        const suya = valor !== null && Number.isFinite(valor) ? valor : 0
        total += suya
        alcanzada += suya * frac
        if (frac >= 0.999) enteras++
        else if (frac > 0) partidas++

        salida.push({
          type: 'Feature',
          geometry: f.geometry,
          properties: conCalculados(f.properties ?? {}, {
            cubierto_pct: +(frac * 100).toFixed(2),
            alcanzado: +(suya * frac).toFixed(1),
          }),
        })
      }

      const pct = total > 0 ? (alcanzada / total) * 100 : 0
      return {
        capa: capaDerivada(
          `Población alcanzada · ${ctx.capa.nombre}`,
          `${campoPob} de ${ctx.capa.nombre} dentro de ${capaCobertura.nombre}`,
          { type: 'FeatureCollection', features: salida },
          {
            tema: temaEscala(
              salida.map((f) => Number(f.properties?.cubierto_pct ?? NaN)),
              'cubierto_pct',
              '% cubierto',
              'Sin color: esas piezas quedan fuera de toda la cobertura.',
              'porcentaje',
            ),
            resumen: [
              { etiqueta: 'Alcanzada', valor: numero(Math.round(alcanzada)) },
              { etiqueta: 'De un total de', valor: numero(Math.round(total)) },
              { etiqueta: 'Cobertura', valor: porcentaje(pct) },
              { etiqueta: 'Sin alcanzar', valor: numero(Math.round(total - alcanzada)) },
              {
                etiqueta: 'Piezas enteras · a medias',
                valor: `${numero(enteras)} · ${numero(partidas)}`,
              },
            ],
            metodo:
              `Cada pieza aporta la parte de «${campoPob}» proporcional a su superficie cubierta: una manzana con 80 habitantes, cubierta a medias, aporta 40. ` +
              'Eso supone que la gente está repartida por igual dentro de la pieza, que es razonable en una manzana y cada vez menos a medida que la pieza crece. ' +
              'Las coberturas que se pisan se unen antes de medir, así que nadie se cuenta dos veces.' +
              (fallidas > 0 ? ` ${numero(fallidas)} pares con geometría inválida se saltaron.` : ''),
          },
        ),
      }
    },
  },

  {
    clave: 'km-zona',
    categoria: 'geoanalisis',
    nombre: 'Kilómetros por zona',
    nota: 'Cuántos kilómetros de esta capa de líneas hay dentro de cada zona, y su densidad.',
    acepta: ['linea', 'mixta'],
    parametros: [
      { tipo: 'capa', clave: 'zonas', rotulo: 'Zonas', formas: ['poligono', 'mixta'] },
      ...FILTRO,
    ],
    correr(ctx) {
      const capaZonas = capaDe(ctx, 'zonas')
      if (!capaZonas) return { error: 'Elige la capa de zonas que reparte los kilómetros.' }
      const zonas = prepararZonas(capaZonas.geo)
      if (zonas.length === 0) return { error: `«${capaZonas.nombre}» no trae polígonos.` }
      const lineas = rasgosFiltrados(ctx).filter((f) => longitudM(f.geometry) > 0)
      if (lineas.length === 0) return { error: 'Con este filtro no queda ninguna línea.' }

      const metros = new Map<number, number>()
      let fuera = 0
      let total = 0
      for (const f of lineas) {
        total += longitudM(f.geometry!)
        const r = longitudPorZona(f.geometry!, zonas)
        fuera += r.fuera
        for (const [i, m] of r.porZona) metros.set(i, (metros.get(i) ?? 0) + m)
      }

      const rasgos: GeoJSON.Feature[] = zonas.map((z) => {
        const m = metros.get(z.indice) ?? 0
        const km2 = z.areaM2 / 1e6
        return {
          type: 'Feature',
          geometry: z.geo.geometry,
          properties: conCalculados(z.props, {
            km: +(m / 1000).toFixed(3),
            area_ha: +(z.areaM2 / 10000).toFixed(2),
            km_km2: km2 > 0 ? +(m / 1000 / km2).toFixed(2) : 0,
          }),
        }
      })

      const resumen: Fila[] = [
        { etiqueta: 'Longitud total', valor: `${numero(Math.round(total / 1000))} km` },
        { etiqueta: 'Dentro de las zonas', valor: `${numero(Math.round((total - fuera) / 1000))} km` },
        {
          etiqueta: 'Zonas con alguna línea',
          valor: `${numero(rasgos.filter((f) => Number(f.properties?.km ?? 0) > 0).length)} de ${numero(zonas.length)}`,
        },
      ]
      if (fuera > 1000) {
        resumen.push({ etiqueta: 'Fuera de toda zona', valor: `${numero(Math.round(fuera / 1000))} km` })
      }

      const { nombre, origen } = tituloDe(ctx, 'Kilómetros por zona', `en ${capaZonas.nombre}`)
      return {
        capa: capaDerivada(nombre, `${origen}, repartido en ${capaZonas.nombre}`, {
          type: 'FeatureCollection',
          features: rasgos,
        }, {
          tema: temaEscala(
            rasgos.map((f) => Number(f.properties?.km ?? NaN)),
            'km',
            'km',
            'Sin color: por esas zonas no pasa ninguna línea de la capa.',
            'longitud',
          ),
          resumen,
          metodo:
            'Cada línea se trocea en pasos de 25 m y cada trocito se asigna entero a la zona donde cae su punto medio, así que el error vive solo en los cruces de límite. El campo km_km2 trae la densidad, que es la cifra justa para comparar zonas de distinto tamaño.',
        }),
      }
    },
  },

  {
    clave: 'superficie-clase',
    categoria: 'geoanalisis',
    nombre: 'Superficie por clase',
    nota: 'Cuántas hectáreas y cuántas piezas hay de cada valor del campo, sin fundir las piezas. Para la clasificación del suelo, el uso o la tipología.',
    acepta: ['poligono', 'mixta'],
    parametros: [
      { tipo: 'campo', clave: 'campo', rotulo: 'Clasificar por', nota: 'El campo cuyas clases se van a medir.' },
    ],
    correr(ctx) {
      const campo = ctx.valores.campo
      if (!campo) return { error: 'Elige el campo que clasifica.' }

      const porClase = new Map<string, { ha: number; piezas: number }>()
      let sinClase = 0
      const rasgos: GeoJSON.Feature[] = []
      for (const f of ctx.capa.geo.features) {
        if (!f.geometry) continue
        const ha = areaHa(f.geometry)
        if (ha === 0) continue
        const bruto = (f.properties ?? {})[campo]
        const clase = bruto === null || bruto === undefined || bruto === '' ? '—' : String(bruto)
        if (clase === '—') sinClase++
        const acum = porClase.get(clase) ?? { ha: 0, piezas: 0 }
        acum.ha += ha
        acum.piezas += 1
        porClase.set(clase, acum)
        rasgos.push({
          type: 'Feature',
          geometry: f.geometry,
          properties: conCalculados((f.properties ?? {}) as Record<string, unknown>, {
            area_ha: +ha.toFixed(3),
          }),
        })
      }
      if (rasgos.length === 0) return { error: 'La capa no trae ninguna superficie que medir.' }

      const total = [...porClase.values()].reduce((s, v) => s + v.ha, 0)
      const resumen: Fila[] = [...porClase.entries()]
        .sort((a, b) => b[1].ha - a[1].ha)
        .map(([clase, v]) => ({
          etiqueta: clase,
          valor: `${numero(Math.round(v.ha))} ha · ${porcentaje((v.ha / total) * 100)} · ${numero(v.piezas)} ${v.piezas === 1 ? 'pieza' : 'piezas'}`,
        }))
      resumen.unshift({ etiqueta: 'Superficie total', valor: `${numero(Math.round(total))} ha` })

      return {
        capa: capaDerivada(
          `Superficie · ${ctx.capa.nombre}`,
          `Superficie por «${campo}» sobre ${ctx.capa.nombre}`,
          { type: 'FeatureCollection', features: rasgos },
          {
            tema: temaEscala(
              rasgos.map((f) => Number(f.properties?.area_ha ?? NaN)),
              'area_ha',
              'ha',
              'Sin color: piezas sin superficie medible.',
              'superficie',
            ),
            resumen,
            metodo: `Superficie medida sobre el elipsoide WGS84, restando los huecos interiores. Cada pieza lleva su área en area_ha, así que la capa exportada ya trae el dato. Las piezas no se funden: si dos se solapan, su superficie cuenta dos veces —para evitarlo, usa Disolver.${sinClase > 0 ? ` ${numero(sinClase)} piezas no traen valor en «${campo}».` : ''}`,
          },
        ),
      }
    },
  },

  {
    clave: 'hotspot',
    categoria: 'geoanalisis',
    nombre: 'Puntos calientes (Gi*)',
    nota: 'Dónde se concentran los registros más de lo que se concentrarían por azar, con su nivel de confianza.',
    acepta: ['punto', 'linea', 'poligono', 'mixta'],
    avisoRepresentante: true,
    parametros: [
      ...FILTRO,
      {
        tipo: 'capa',
        clave: 'ambito',
        rotulo: 'Ámbito',
        formas: ['poligono', 'mixta'],
        opcional: true,
        vacio: 'Recuadro de los propios registros',
        nota: 'Sin un límite cargado, el ámbito es el recuadro de los registros con medio kilómetro de margen. Eso mete en el cálculo esquinas donde no hay ciudad, y esas celdas vacías bajan la media: el resultado sale algo más caliente de lo que saldría contra un límite de verdad.',
      },
      {
        tipo: 'opcion',
        clave: 'celda',
        rotulo: 'Lado de celda',
        defecto: '150',
        opciones: CELDAS_HOTSPOT.map((m) => ({ valor: String(m), rotulo: `${m} m` })),
      },
    ],
    correr(ctx) {
      const elegidos = registrosDe(ctx)
      if (elegidos.length === 0) return { error: 'Con este filtro no entra ningún registro.' }
      const capaAmbito = capaDe(ctx, 'ambito')
      const piezas = capaAmbito ? piezasDe(capaAmbito) : recuadroDe(elegidos)
      if (piezas.length === 0) {
        return { error: `«${capaAmbito?.nombre}» no trae polígonos, así que no sirve de ámbito.` }
      }
      const celda = numeroDe(ctx, 'celda', 150)
      const clase = ctx.valores.valor || TODA_LA_CATEGORIA
      const todos = puntosDe(ctx.capa, ctx.valores.campo || null)
      const h = calcularHotspot(todos, piezas, CATEGORIA, clase, celda, ctx.capa.nombre)
      if (!h) return { error: 'El cálculo no devolvió nada: revisa el ámbito y el tamaño de celda.' }

      const resumen: Fila[] = [
        { etiqueta: 'Registros', valor: numero(h.registros) },
        {
          etiqueta: 'En zona caliente (95 % o más)',
          valor: `${numero(h.registrosEnCaliente)} · ${porcentaje((h.registrosEnCaliente / Math.max(1, h.registros)) * 100)}`,
        },
        { etiqueta: 'Celdas calientes / frías', valor: `${numero(h.calientes)} / ${numero(h.frias)}` },
        { etiqueta: 'Celdas del ámbito', valor: numero(h.celdasAnalizadas) },
        {
          etiqueta: 'z máximo',
          valor: h.zMaximo.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        },
      ]
      const { nombre, origen } = tituloDe(
        ctx,
        'Puntos calientes',
        capaAmbito ? `en ${capaAmbito.nombre}` : '',
      )
      return {
        capa: capaDerivada(nombre, origen, h.geo, {
          tema: {
            campo: 'grado',
            unidad: 'confianza',
            coincidencias: [
              { valor: 3, color: '#c0453b', rotulo: 'Caliente · 99 %' },
              { valor: 2, color: '#e08a4a', rotulo: 'Caliente · 95 %' },
              { valor: 1, color: '#f2c9a0', rotulo: 'Caliente · 90 %' },
              { valor: -1, color: '#c5d7e4', rotulo: 'Frío · 90 %' },
              { valor: -2, color: '#7fa8c4', rotulo: 'Frío · 95 %' },
              { valor: -3, color: '#2c6fb5', rotulo: 'Frío · 99 %' },
            ],
            notaVacio: 'Sin color: ahí la concentración no se distingue del resto del ámbito.',
          },
          resumen,
          metodo: `Getis-Ord Gi* con celda de ${h.celdaM} m y vecindad de ${numero(h.bandaM)} m, sobre ${capaAmbito ? capaAmbito.nombre : 'el recuadro de los registros'}. Las celdas vacías del ámbito entran en el cálculo.`,
        }),
        puntos: elegidos,
        ambito: {
          type: 'FeatureCollection',
          features: piezas.map((p) => ({
            type: 'Feature',
            geometry: { type: 'Polygon', coordinates: p as number[][][] },
            properties: {},
          })),
        },
        aviso: capaAmbito
          ? undefined
          : 'Ámbito deducido del recuadro de los registros: el resultado sale algo más caliente de lo que saldría contra un límite cargado.',
      }
    },
  },

  {
    clave: 'agrupamiento',
    categoria: 'geoanalisis',
    nombre: 'Agrupamiento espacial',
    nota: 'Reparte los registros en el número de grupos que pidas, juntando los que están cerca. Para proponer zonas de trabajo, rutas o sectores de inspección.',
    acepta: ['punto', 'linea', 'poligono', 'mixta'],
    avisoRepresentante: true,
    parametros: [
      {
        tipo: 'numero',
        clave: 'grupos',
        rotulo: 'Cuántos grupos',
        defecto: 6,
        min: 2,
        max: 40,
        paso: 1,
        nota: 'El reparto busca que cada grupo quede compacto, no que todos tengan el mismo número de registros.',
      },
      ...FILTRO,
    ],
    correr(ctx) {
      const elegidos = registrosDe(ctx)
      if (elegidos.length < 2) return { error: 'Hacen falta al menos dos registros.' }
      const grupos = Math.round(numeroDe(ctx, 'grupos', 6))
      if (grupos < 2) return { error: 'Hacen falta al menos dos grupos.' }
      if (grupos > elegidos.length) {
        return { error: `Hay ${numero(elegidos.length)} registros: no se pueden hacer ${numero(grupos)} grupos.` }
      }

      let oeste = Infinity
      let sur = Infinity
      let este = -Infinity
      let norte = -Infinity
      for (const p of elegidos) {
        if (p.lon < oeste) oeste = p.lon
        if (p.lon > este) este = p.lon
        if (p.lat < sur) sur = p.lat
        if (p.lat > norte) norte = p.lat
      }
      const plano = planoLocal((oeste + este) / 2, (sur + norte) / 2)
      const enMetros = elegidos.map((p) => plano.aMetros(p.lon, p.lat))
      const { asignacion, centros, vueltasUsadas } = kMedias(enMetros, grupos)

      const rasgos: GeoJSON.Feature[] = elegidos.map((p, i) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        properties: conCalculados(p.props, { grupo: asignacion[i] + 1 }),
      }))

      const cuenta = new Map<number, number>()
      for (const g of asignacion) cuenta.set(g, (cuenta.get(g) ?? 0) + 1)
      const resumen: Fila[] = [...cuenta.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([g, n]) => ({ etiqueta: `Grupo ${g + 1}`, valor: `${numero(n)} registros` }))
      resumen.unshift({ etiqueta: 'Registros', valor: numero(elegidos.length) })

      const { nombre, origen } = tituloDe(ctx, `Agrupamiento en ${grupos}`)
      return {
        capa: capaDerivada(nombre, origen, { type: 'FeatureCollection', features: rasgos }, {
          /*
           * POR CATEGORIAS, NO POR ESCALA.
           *
           * El grupo 5 no es «más» que el grupo 1: son dos sectores de
           * trabajo, y el número que llevan es una etiqueta. Pintarlos con la
           * rampa azul —de claro a oscuro según el número— decía justo lo
           * contrario, y el propio texto de la leyenda tenía que desmentir al
           * mapa: «el color solo separa grupos». Ahora el color solo separa de
           * verdad, y la frase sobra.
           */
          tema: {
            campo: 'grupo',
            unidad: 'grupo',
            medida: 'nominal',
            coincidencias: centros.map((_, i) => ({
              valor: i + 1,
              color: PALETA_NOMINAL[i % PALETA_NOMINAL.length],
              rotulo: `Grupo ${i + 1}`,
            })),
            // Un registro sin grupo no puede quedar transparente: un punto que
            // no se ve es un punto que no existe para quien mira el mapa.
            respaldo: COLOR_SIN_DATO,
          },
          resumen,
          metodo: `K-medias sobre el plano métrico local, con semillas separadas lo más posible y ${numero(vueltasUsadas)} vueltas hasta estabilizarse. Es determinista: con los mismos datos da siempre el mismo reparto. Los centros finales quedan en ${centros.length} grupos.`,
        }),
        puntos: elegidos,
      }
    },
  },
]

export { areaM2, _planoDe }
