import { NextResponse, type NextRequest } from "next/server";

import {
  borrarFilas,
  cerrarTabla,
  espacioUsadoMb,
  sumarEspacioEstimado,
  guardarFilas,
  LIMITE_MB,
  registrarInventario,
  registrarLatido,
  registrarResumen,
  tablasPedidas,
  tablaVigente,
} from "@/lib/contpaqi/store";
import { secretosIguales } from "@/lib/telegram/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_FILAS = 2_000;

type Peticion = {
  accion?: string;
  base?: unknown;
  tabla?: unknown;
  generacion?: unknown;
  filas?: unknown;
  llaves?: unknown;
  tablas?: unknown;
  error?: unknown;
  [campo: string]: unknown;
};

function texto(valor: unknown) {
  return typeof valor === "string" && valor.length > 0 && valor.length <= 300 ? valor : null;
}

/** Recibe lo que envía el programa puente instalado junto a CONTPAQi. */
export async function POST(request: NextRequest) {
  const token = process.env.CONTPAQI_SYNC_TOKEN;
  if (!token) return NextResponse.json({ error: "Falta CONTPAQI_SYNC_TOKEN en el servidor" }, { status: 503 });
  const recibido = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null;
  if (!secretosIguales(recibido, token)) return NextResponse.json({ error: "Token incorrecto" }, { status: 401 });

  const peticion = (await request.json().catch(() => null)) as Peticion | null;
  if (!peticion) return NextResponse.json({ error: "Cuerpo no válido" }, { status: 400 });

  try {
    if (peticion.accion === "latido") {
      await registrarLatido({ equipo: peticion.equipo, version: peticion.version, administrador: peticion.administrador, error: peticion.error ?? null, duracionSegundos: peticion.duracionSegundos });
      return NextResponse.json({ ok: true });
    }

    // Vuelta normal: solo lee qué tablas copiar, sin escribir nada.
    if (peticion.accion === "configuracion") {
      return NextResponse.json({ tablas: await tablasPedidas() });
    }

    // Cierre de vuelta: estado del equipo y de las tablas que cambiaron, en una sola llamada.
    if (peticion.accion === "resumen") {
      const tablas = Array.isArray(peticion.tablas) ? peticion.tablas.slice(0, 5_000) : [];
      await registrarResumen({
        equipo: peticion.equipo,
        version: peticion.version,
        administrador: peticion.administrador,
        error: typeof peticion.error === "string" ? peticion.error.slice(0, 500) : null,
        duracionSegundos: peticion.duracionSegundos,
        ...(Array.isArray(peticion.sinAcceso) ? { sinAcceso: peticion.sinAcceso } : {}),
        tablas,
      });
      return NextResponse.json({ ok: true });
    }

    if (peticion.accion === "inventario") {
      if (!Array.isArray(peticion.tablas)) return NextResponse.json({ error: "Faltan tablas" }, { status: 400 });
      await registrarLatido({
        equipo: peticion.equipo,
        version: peticion.version,
        administrador: peticion.administrador,
        sinAcceso: Array.isArray(peticion.sinAcceso) ? peticion.sinAcceso : [],
      });
      return NextResponse.json({ tablas: await registrarInventario(peticion.tablas) });
    }

    const base = texto(peticion.base);
    const tabla = texto(peticion.tabla);
    if (!base || !tabla) return NextResponse.json({ error: "Faltan base o tabla" }, { status: 400 });

    if (peticion.accion === "fin") {
      await cerrarTabla(base, tabla, Number(peticion.filas) || 0, typeof peticion.error === "string" ? peticion.error.slice(0, 500) : null);
      return NextResponse.json({ ok: true });
    }

    if (peticion.accion === "filas" || peticion.accion === "borrar") {
      // Si Dirección la apagó o pidió reenviarla, el programa puente debe soltarla.
      if (!(await tablaVigente(base, tabla, Number(peticion.generacion)))) {
        return NextResponse.json({ error: "La tabla cambió en OXDA" }, { status: 409 });
      }
      if (peticion.accion === "filas") {
        const filas = peticion.filas;
        const validas = Array.isArray(filas) && filas.length <= MAX_FILAS && filas.every((fila) =>
          typeof fila === "object" && fila !== null && texto((fila as { llave?: unknown }).llave) !== null
          && typeof (fila as { datos?: unknown }).datos === "object");
        if (!validas) return NextResponse.json({ error: "Filas no válidas" }, { status: 400 });
        const usado = await espacioUsadoMb();
        if (usado >= LIMITE_MB) {
          return NextResponse.json({ error: `Se alcanzó el límite de espacio para CONTPAQi (${usado} de ${LIMITE_MB} MB)` }, { status: 413 });
        }
        const guardadas = await guardarFilas(base, tabla, filas as Array<{ llave: string; datos: unknown }>);
        sumarEspacioEstimado(Number(request.headers.get("content-length")) || 0);
        return NextResponse.json({ guardadas });
      }
      const llaves = peticion.llaves;
      if (!Array.isArray(llaves) || llaves.length > MAX_FILAS || !llaves.every((llave) => texto(llave) !== null)) {
        return NextResponse.json({ error: "Llaves no válidas" }, { status: 400 });
      }
      return NextResponse.json({ borradas: await borrarFilas(base, tabla, llaves as string[]) });
    }

    return NextResponse.json({ error: "Acción desconocida" }, { status: 400 });
  } catch (error) {
    console.error("[contpaqi] error al guardar", peticion.accion, error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Error al guardar" }, { status: 500 });
  }
}
