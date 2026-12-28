import { abrirBloque, bytesDePostgres, type FilaContpaqi } from "@/lib/contpaqi/bloques";
import { adminClient } from "@/lib/supabase/api";

export type TablaContpaqi = {
  base: string;
  tabla: string;
  producto: string;
  filas: number;
  tamano_mb: number | null;
  llave: string[];
  sincronizar: boolean;
  generacion: number;
  filas_sincronizadas: number | null;
  sincronizada_at: string | null;
  error: string | null;
  vista_at: string;
};

export type AgenteContpaqi = {
  equipo: string | null;
  version: string | null;
  administrador: boolean | null;
  sin_acceso: string[];
  ultimo_contacto: string | null;
  ultima_sync: string | null;
  ultimo_error: string | null;
  duracion_segundos: number | null;
};

const COLUMNAS_TABLA =
  "base, tabla, producto, filas, tamano_mb, llave, sincronizar, generacion, filas_sincronizadas, sincronizada_at, error, vista_at";

function exigir<T>(resultado: { data: T; error: { message: string } | null }) {
  if (resultado.error) throw new Error(resultado.error.message);
  return resultado.data;
}

/* ---------- Programa puente ---------- */

/** Tope de espacio para la copia de CONTPAQi, para no llenar la base de Supabase. */
export const LIMITE_MB = Number(process.env.CONTPAQI_LIMITE_MB) || 200;

let espacioCache: { mb: number; hasta: number } | null = null;

/**
 * Tamaño de la copia. Se mide en la base como mucho una vez por minuto en cada instancia y,
 * entre mediciones, se suma lo recibido para que el límite frene a tiempo en copias grandes.
 */
export async function espacioUsadoMb(fresco = false) {
  if (!fresco && espacioCache && espacioCache.hasta > Date.now()) return espacioCache.mb;
  const resultado = await adminClient().rpc("contpaqi_espacio_mb");
  const mb = Number(exigir(resultado)) || 0;
  espacioCache = { mb, hasta: Date.now() + 60_000 };
  return mb;
}

/** Los bloques llegan en base64 y se guardan en binario: ocupan más o menos 0.8 de lo recibido. */
export function sumarEspacioEstimado(bytes: number) {
  if (espacioCache) espacioCache.mb += (bytes * 0.8) / 1_048_576;
}

export async function tablasPedidas() {
  const resultado = await adminClient().rpc("contpaqi_tablas_pedidas");
  return exigir(resultado) as Array<{ base: string; tabla: string; generacion: number }>;
}

export async function registrarResumen(datos: Record<string, unknown>) {
  exigir(await adminClient().rpc("contpaqi_resumen", { p: datos }));
}

export async function registrarInventario(tablas: unknown[]) {
  const resultado = await adminClient().rpc("contpaqi_registrar_inventario", { p_tablas: tablas });
  return exigir(resultado) as Array<{ base: string; tabla: string; generacion: number }>;
}

/** La tabla debe seguir activa y en la misma generación; si no, el programa puente se detiene. */
export async function tablaVigente(base: string, tabla: string, generacion: number) {
  const resultado = await adminClient()
    .from("contpaqi_tablas")
    .select("sincronizar, generacion")
    .eq("base", base)
    .eq("tabla", tabla)
    .maybeSingle();
  const fila = exigir(resultado) as { sincronizar: boolean; generacion: number } | null;
  return Boolean(fila?.sincronizar && fila.generacion === generacion);
}

export type BloqueRecibido = { id: string; filas: number; datos: string };

export async function guardarBloques(base: string, tabla: string, bloques: BloqueRecibido[]) {
  const resultado = await adminClient().rpc("contpaqi_guardar_bloques", { p_base: base, p_tabla: tabla, p_bloques: bloques });
  return exigir(resultado) as number;
}

export async function borrarBloques(base: string, tabla: string, bloques: string[]) {
  const resultado = await adminClient().rpc("contpaqi_borrar_bloques", { p_base: base, p_tabla: tabla, p_bloques: bloques });
  return exigir(resultado) as number;
}

export async function cerrarTabla(base: string, tabla: string, filas: number, error: string | null) {
  exigir(
    await adminClient()
      .from("contpaqi_tablas")
      .update(error ? { error } : { filas_sincronizadas: filas, sincronizada_at: new Date().toISOString(), error: null })
      .eq("base", base)
      .eq("tabla", tabla),
  );
}

export async function registrarLatido(datos: Record<string, unknown>) {
  exigir(await adminClient().rpc("contpaqi_latido", { p: datos }));
}

/* ---------- Panel ---------- */

export async function leerPanel() {
  const cliente = adminClient();
  const [agente, tablas] = await Promise.all([
    cliente.from("contpaqi_agente").select("*").maybeSingle(),
    cliente.from("contpaqi_tablas").select(COLUMNAS_TABLA).order("base").order("tabla"),
  ]);
  return {
    agente: exigir(agente) as AgenteContpaqi | null,
    tablas: exigir(tablas) as unknown as TablaContpaqi[],
    espacio: { usadoMb: await espacioUsadoMb(true), limiteMb: LIMITE_MB },
  };
}

const BLOQUES_POR_LECTURA = 20;

/** Lee la copia de una tabla bloque por bloque, con todas las columnas o solo las pedidas. */
export async function* leerTabla(base: string, tabla: string, columnas?: readonly string[]): AsyncGenerator<FilaContpaqi[]> {
  let ultimo = "";
  while (true) {
    const resultado = await adminClient()
      .from("contpaqi_bloques")
      .select("bloque, datos")
      .eq("base", base)
      .eq("tabla", tabla)
      .gt("bloque", ultimo)
      .order("bloque")
      .limit(BLOQUES_POR_LECTURA);
    const bloques = exigir(resultado) as Array<{ bloque: string; datos: string }>;
    for (const bloque of bloques) yield abrirBloque(bytesDePostgres(bloque.datos), columnas);
    if (bloques.length < BLOQUES_POR_LECTURA) return;
    ultimo = bloques[bloques.length - 1].bloque;
  }
}

/** Primeras filas de una tabla para el panel, sin los campos vacíos. */
export async function muestra(base: string, tabla: string) {
  const resultado = await adminClient()
    .from("contpaqi_bloques")
    .select("datos")
    .eq("base", base)
    .eq("tabla", tabla)
    .order("bloque")
    .limit(1);
  const [bloque] = exigir(resultado) as Array<{ datos: string }>;
  if (!bloque) return [];
  return abrirBloque(bytesDePostgres(bloque.datos)).slice(0, 20).map((fila) =>
    Object.fromEntries(Object.entries(fila).filter(([, valor]) => valor !== null && valor !== "")));
}

/** Activa o apaga tablas. Apagar o reenviar vacía la copia; con una generación nueva, el programa puente la manda completa. */
export async function cambiarTablas(base: string, tabla: string | null, cambio: { sincronizar?: boolean; reenviar?: boolean }) {
  const cliente = adminClient();
  let consulta = cliente.from("contpaqi_tablas").select("tabla, generacion").eq("base", base);
  if (tabla) consulta = consulta.eq("tabla", tabla);
  const afectadas = exigir(await consulta) as Array<{ tabla: string; generacion: number }>;

  for (const fila of afectadas) {
    const vaciar = cambio.sincronizar === false || cambio.reenviar === true;
    if (vaciar) {
      exigir(await cliente.from("contpaqi_bloques").delete().eq("base", base).eq("tabla", fila.tabla));
    }
    exigir(
      await cliente
        .from("contpaqi_tablas")
        .update({
          ...(cambio.sincronizar === undefined ? {} : { sincronizar: cambio.sincronizar }),
          ...(vaciar ? { generacion: fila.generacion + 1, filas_sincronizadas: null, sincronizada_at: null, error: null } : {}),
        })
        .eq("base", base)
        .eq("tabla", fila.tabla),
    );
  }
  return afectadas.length;
}
