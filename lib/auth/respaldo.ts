import { scryptSync, timingSafeEqual } from "node:crypto";

import { getProfile, type ProfileId } from "@/lib/profiles";

// Contraseñas de emergencia para entrar cuando Supabase no responde. Se generan con
// scripts/accesos_respaldo.mjs y viven en ACCESOS_RESPALDO como usuario:perfil:sal:hash;...
export function validarRespaldo(usuario: string, password: string): ProfileId | null {
  const limpio = usuario.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  for (const entrada of (process.env.ACCESOS_RESPALDO ?? "").split(";")) {
    const [nombre, perfil, sal, hash] = entrada.trim().split(":");
    if (!nombre || !perfil || !sal || !hash || nombre !== limpio) continue;
    const esperado = Buffer.from(hash, "base64url");
    const calculado = scryptSync(password, Buffer.from(sal, "base64url"), esperado.length);
    return timingSafeEqual(calculado, esperado) ? getProfile(perfil as ProfileId)?.id ?? null : null;
  }
  return null;
}
