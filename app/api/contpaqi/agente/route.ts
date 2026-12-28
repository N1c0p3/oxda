import { NextResponse, type NextRequest } from "next/server";

import {
  borrarBloques,
  cerrarTabla,
  espacioUsadoMb,
  sumarEspacioEstimado,
  guardarBloques,
  LIMITE_MB,
  registrarInventario,
  registrarLatido,
  registrarResumen,
  tablasPedidas,
  tablaVigente,
  type BloqueRecibido,
} from "@/lib/contpaqi/store";
import { secretosIguales } from "@/lib/telegram/admin";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const MAX_BLOQUES = 200;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

type Peticion = {
  accion?: string;
  base?: unknown;
  tabla?: unknown;
  generacion?: unknown;
  filas?: unknown;
  bloques?: unknown;
  tablas?: unknown;
  error?: unknown;
  [campo: string]: unknown;
};

function texto(valor: unknown) {
  return typeof valor === "string" && valor.length > 0 && valor.length <= 300 ? valor : null;
}

function esBloque(valor: unknown): valor is BloqueRecibido {
  if (typeof valor !== "object" || valor === null) return false;
  const { id, filas, datos } = valor as Record<string, unknown>;
  return texto(id) !== null && Number.isInteger(filas) && (filas as number) > 0 && typeof datos === "string" && BASE64.test(datos);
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

    if (peticion.accion === "filas") {
      return NextResponse.json({ error: "Esta versión del programa puente ya no es compatible. Instala OxdaContpaqi.exe 2.0.0 o posterior." }, { status: 400 });
    }

    if (peticion.accion === "bloques" || peticion.accion === "borrar") {
      const bloques = peticion.bloques;
      if (!Array.isArray(bloques) || bloques.length > MAX_BLOQUES) return NextResponse.json({ error: "Bloques no válidos" }, { status: 400 });
      // Si Dirección la apagó o pidió reenviarla, el programa puente debe soltarla.
      if (!(await tablaVigente(base, tabla, Number(peticion.generacion)))) {
        return NextResponse.json({ error: "La tabla cambió en OXDA" }, { status: 409 });
      }
      if (peticion.accion === "bloques") {
        if (!bloques.every(esBloque)) return NextResponse.json({ error: "Bloques no válidos" }, { status: 400 });
        const usado = await espacioUsadoMb();
        if (usado >= LIMITE_MB) {
          return NextResponse.json({ error: `Se alcanzó el límite de espacio para CONTPAQi (${usado} de ${LIMITE_MB} MB)` }, { status: 413 });
        }
        const guardados = await guardarBloques(base, tabla, bloques);
        sumarEspacioEstimado(Number(request.headers.get("content-length")) || 0);
        return NextResponse.json({ guardados });
      }
      if (!bloques.every((id) => texto(id) !== null)) return NextResponse.json({ error: "Bloques no válidos" }, { status: 400 });
      return NextResponse.json({ borrados: await borrarBloques(base, tabla, bloques as string[]) });
    }

    return NextResponse.json({ error: "Acción desconocida" }, { status: 400 });
  } catch (error) {
    console.error("[contpaqi] error al guardar", peticion.accion, error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Error al guardar" }, { status: 500 });
  }
}
