import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { COOKIE_SESION, crearSesion, DURACION_SESION_SEGUNDOS } from "@/lib/auth/sesion";
import { validarRespaldo } from "@/lib/auth/respaldo";
import { correoDeUsuario, integrante, normalizarUsuario } from "@/lib/auth/usuarios";
import { getProfile, type ProfileId } from "@/lib/profiles";

export const dynamic = "force-dynamic";

const CREDENCIALES_INVALIDAS = "Usuario o contraseña incorrectos";

export async function POST(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey || !process.env.AUTH_SECRET) {
    return NextResponse.json({ error: "El acceso no está configurado" }, { status: 503 });
  }

  const payload = (await request.json().catch(() => ({}))) as { usuario?: unknown; password?: unknown };
  if (typeof payload.usuario !== "string" || typeof payload.password !== "string" || !payload.usuario || !payload.password) {
    return NextResponse.json({ error: CREDENCIALES_INVALIDAS }, { status: 401 });
  }

  const cliente = createClient(supabaseUrl, supabaseAnonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await cliente.auth.signInWithPassword({
    email: correoDeUsuario(payload.usuario),
    password: payload.password,
  });
  if (error?.status === 429) {
    return NextResponse.json({ error: "Demasiados intentos. Espera unos minutos." }, { status: 429 });
  }

  // Si Supabase no responde (caído, bloqueado o sin red), se aceptan las contraseñas de
  // respaldo. Con Supabase activo solo valen las normales.
  const supabaseNoDisponible = Boolean(error) && (!error?.status || error.status === 402 || error.status >= 500);
  const perfilRespaldo = supabaseNoDisponible ? validarRespaldo(payload.usuario, payload.password) : null;

  // El perfil vive en app_metadata, que solo se escribe con la clave de servicio.
  // Quien se registre por su cuenta en Supabase no tiene perfil y no entra.
  const perfil = perfilRespaldo
    ? getProfile(perfilRespaldo)
    : getProfile((data.user?.app_metadata?.perfil ?? null) as ProfileId | null);
  if ((error && !perfilRespaldo) || !perfil) {
    return NextResponse.json({ error: CREDENCIALES_INVALIDAS }, { status: 401 });
  }
  // Un vendedor sin ficha en EQUIPO no tendría con qué filtrar sus prospectos: vería los de todos.
  if (perfil.id === "vendedor" && integrante(payload.usuario)?.perfil !== "vendedor") {
    return NextResponse.json({ error: CREDENCIALES_INVALIDAS }, { status: 401 });
  }

  const respuesta = NextResponse.json({ ok: true });
  respuesta.cookies.set(COOKIE_SESION, crearSesion(perfil.id, Boolean(perfilRespaldo), normalizarUsuario(payload.usuario)), {
    httpOnly: true,
    sameSite: "lax",
    secure: request.nextUrl.protocol === "https:",
    path: "/",
    maxAge: DURACION_SESION_SEGUNDOS,
  });
  return respuesta;
}
