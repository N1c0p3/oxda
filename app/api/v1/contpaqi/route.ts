import { NextResponse, type NextRequest } from "next/server";

import { COOKIE_SESION, leerSesion } from "@/lib/auth/sesion";
import { cambiarTablas, leerPanel, muestra } from "@/lib/contpaqi/store";
import { canAccessPath, getProfile, type ProfileId } from "@/lib/profiles";

export const dynamic = "force-dynamic";

// Trae contabilidad y, si se activa, nómina: solo quien abre /contpaqi puede leerlo.
function rechazarSinPermiso(request: NextRequest) {
  const perfil = getProfile((leerSesion(request.cookies.get(COOKIE_SESION)?.value)?.perfil ?? null) as ProfileId | null);
  if (perfil && canAccessPath(perfil, "/contpaqi")) return null;
  return NextResponse.json({ error: "Tu perfil no permite ver CONTPAQi" }, { status: 403 });
}

export async function GET(request: NextRequest) {
  const rechazo = rechazarSinPermiso(request);
  if (rechazo) return rechazo;
  const base = request.nextUrl.searchParams.get("base");
  const tabla = request.nextUrl.searchParams.get("tabla");
  if (base && tabla) return NextResponse.json({ filas: await muestra(base, tabla) });
  return NextResponse.json(await leerPanel());
}

export async function PATCH(request: NextRequest) {
  const rechazo = rechazarSinPermiso(request);
  if (rechazo) return rechazo;
  const cuerpo = (await request.json().catch(() => ({}))) as { base?: unknown; tabla?: unknown; sincronizar?: unknown; reenviar?: unknown };
  if (typeof cuerpo.base !== "string" || (cuerpo.tabla !== undefined && typeof cuerpo.tabla !== "string")) {
    return NextResponse.json({ error: "Indica la base y, si aplica, la tabla" }, { status: 400 });
  }
  const cambio = {
    ...(typeof cuerpo.sincronizar === "boolean" ? { sincronizar: cuerpo.sincronizar } : {}),
    ...(cuerpo.reenviar === true ? { reenviar: true } : {}),
  };
  if (Object.keys(cambio).length === 0) return NextResponse.json({ error: "Nada que cambiar" }, { status: 400 });
  const afectadas = await cambiarTablas(cuerpo.base, (cuerpo.tabla as string | undefined) ?? null, cambio);
  return NextResponse.json({ afectadas });
}
