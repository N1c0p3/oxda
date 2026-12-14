import { NextResponse, type NextRequest } from "next/server";

import { COOKIE_SESION, leerSesion } from "@/lib/auth/sesion";
import { integrante } from "@/lib/auth/usuarios";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest) {
  const sesion = leerSesion(request.cookies.get(COOKIE_SESION)?.value);
  if (!sesion) return NextResponse.json({ error: "Sesión no válida" }, { status: 401 });
  const persona = integrante(sesion.usuario);
  return NextResponse.json({
    perfil: sesion.perfil,
    respaldo: sesion.respaldo === true,
    persona: persona ? { usuario: persona.usuario, nombre: persona.nombre, asesor: persona.asesor } : null,
  });
}
