import { NextResponse, type NextRequest } from "next/server";

import { COOKIE_SESION, leerSesion } from "@/lib/auth/sesion";
import { integrante } from "@/lib/auth/usuarios";
import { normalizeCatalogText } from "@/lib/commercial-catalog";
import { adminClient } from "@/lib/supabase/api";

/**
 * Asesor al que se limita el CRM: el del vendedor que hizo la petición, o null si
 * quien pide ve todos los prospectos (Gama, Dirección…). Un vendedor sin ficha queda
 * con "" para que no vea nada.
 */
export function asesorDeLaSesion(request: NextRequest): string | null {
  const sesion = leerSesion(request.cookies.get(COOKIE_SESION)?.value);
  if (sesion?.perfil !== "vendedor") return null;
  return integrante(sesion.usuario)?.asesor ?? "";
}

// Nunca coincide con un vendedor real: un vendedor sin ficha no ve nada.
const NADIE = "\u2205";

/**
 * Clave con la que el vendedor aparece en clientes, cartera y ventas ("MARIO"), o null
 * si quien pide ve todo.
 */
export function vendedorDeLaSesion(request: NextRequest): string | null {
  const asesor = asesorDeLaSesion(request);
  if (asesor === null) return null;
  return asesor ? normalizeCatalogText(asesor) : NADIE;
}

/** En los datos el vendedor viene como "MARIO", "Mario" o "mario". */
export function esDelVendedor(clave: string, valor: string | null | undefined) {
  return normalizeCatalogText(valor ?? "") === clave;
}

/** Responde 404 si el prospecto no es del vendedor; así no se revela que existe. */
export async function exigirProspectoPropio(request: NextRequest, prospectoId: number) {
  const asesor = asesorDeLaSesion(request);
  if (asesor === null) return null;
  const { data } = await adminClient().from("crm_prospectos").select("asesor").eq("id", prospectoId).maybeSingle();
  if (data && data.asesor === asesor) return null;
  return NextResponse.json({ error: "Prospecto no encontrado" }, { status: 404 });
}
