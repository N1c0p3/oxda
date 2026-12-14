import { NextResponse, type NextRequest } from "next/server";

import { COOKIE_SESION, leerSesion } from "@/lib/auth/sesion";
import { canAccessPath, getProfile, type AppProfile, type ProfileId } from "@/lib/profiles";

// El webhook de Telegram y el programa puente de CONTPAQi validan su propio secreto.
const RUTAS_PUBLICAS = ["/login", "/api/auth/login", "/api/auth/logout", "/api/telegram/webhook", "/api/contpaqi/agente"];

// Cada escritura exige acceso a la pantalla que la hace. Lo que no esté aquí se rechaza.
const ESCRITURAS: Array<{ prefijo: string; pantallas: string[] }> = [
  { prefijo: "/api/v1/clientes", pantallas: ["/clientes"] },
  { prefijo: "/api/v1/comisiones", pantallas: ["/cuentas-por-pagar", "/logistica/prediccion"] },
  { prefijo: "/api/v1/contpaqi", pantallas: ["/contpaqi"] },
  { prefijo: "/api/v1/crm", pantallas: ["/crm", "/pipeline"] },
  { prefijo: "/api/v1/inventarios/reporte", pantallas: ["/inventarios/reporte"] },
  { prefijo: "/api/v1/inventarios/movimientos", pantallas: ["/inventarios"] },
  { prefijo: "/api/v1/logistica", pantallas: ["/logistica"] },
  { prefijo: "/api/v1/maggie", pantallas: ["/maggie"] },
  { prefijo: "/api/v1/produccion", pantallas: ["/produccion"] },
  { prefijo: "/api/v1/productos", pantallas: ["/costeo"] },
  { prefijo: "/api/v1/ventas/pedidos", pantallas: ["/ventas"] },
  { prefijo: "/api/v1/telegram", pantallas: ["/telegram"] },
];

// Un vendedor solo usa estas API, y cada una filtra por su asesor o vendedor. Las demás
// (resumen, comisiones, inventarios…) son de toda la empresa.
const API_VENDEDOR = [
  "/api/auth",
  "/api/v1/crm/prospectos",
  "/api/v1/productos",
  "/api/v1/ventas/pedidos",
  "/api/v1/ventas/analitica",
  "/api/v1/cobranza/documentos",
  "/api/v1/dashboard/zonas",
];

function puedeEscribir(perfil: AppProfile, pathname: string) {
  const regla = ESCRITURAS.find(({ prefijo }) => pathname === prefijo || pathname.startsWith(`${prefijo}/`));
  return regla?.pantallas.some((pantalla) => canAccessPath(perfil, pantalla)) ?? false;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const sesion = leerSesion(request.cookies.get(COOKIE_SESION)?.value);
  const perfil = getProfile((sesion?.perfil ?? null) as ProfileId | null);

  if (pathname === "/login" && perfil) return NextResponse.redirect(new URL("/dashboard", request.url));
  if (RUTAS_PUBLICAS.includes(pathname)) return NextResponse.next();

  const esApi = pathname.startsWith("/api/");
  if (!perfil) {
    if (esApi) return NextResponse.json({ error: "Inicia sesión" }, { status: 401 });
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(login);
  }

  if (esApi) {
    if (perfil.id === "vendedor" && !API_VENDEDOR.some((prefijo) => pathname === prefijo || pathname.startsWith(`${prefijo}/`))) {
      return NextResponse.json({ error: "Tu perfil no permite esta consulta" }, { status: 403 });
    }
    const escribe = !["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (escribe && !puedeEscribir(perfil, pathname)) {
      return NextResponse.json({ error: "Tu perfil no permite esta acción" }, { status: 403 });
    }
    return NextResponse.next();
  }

  // public/data trae ventas e inventario de toda la empresa; ninguna pantalla de vendedor lo usa.
  if ((pathname.startsWith("/data/") && perfil.id !== "vendedor") || canAccessPath(perfil, pathname)) return NextResponse.next();
  return NextResponse.redirect(new URL("/dashboard", request.url));
}

export const config = {
  // Lo demás en public/, como public/data, también pasa por aquí. Los archivos de
  // public/maggie quedan abiertos para que Telegram y la activación del bot los lean.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|maggie/).*)"],
};
