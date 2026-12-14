import type { ProfileId } from "@/lib/profiles";

// Supabase Auth identifica por correo; el equipo entra solo con su usuario.
const DOMINIO = "oxda.space";

export function normalizarUsuario(usuario: string) {
  return usuario.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

export function correoDeUsuario(usuario: string) {
  return `${normalizarUsuario(usuario)}@${DOMINIO}`;
}

export type Integrante = {
  usuario: string;
  nombre: string;
  perfil: ProfileId;
  /** Nombre con el que aparece como asesor en el CRM; limita lo que ve. */
  asesor: string;
  /** Usuario de su jefe directo. */
  jefe: string;
};

/** Vendedores con cuenta propia. Gama (perfil ventas) es su jefa directa y ve lo de todos. */
export const EQUIPO: Integrante[] = [
  { usuario: "antonio", nombre: "José Antonio Velázquez", perfil: "vendedor", asesor: "Antonio", jefe: "gama" },
  { usuario: "gilberto", nombre: "Gilberto Becerra", perfil: "vendedor", asesor: "Gilberto", jefe: "gama" },
  { usuario: "gabriela", nombre: "Ana Gabriela Quiroz", perfil: "vendedor", asesor: "Gabriela", jefe: "gama" },
  { usuario: "mario", nombre: "Mario Durán", perfil: "vendedor", asesor: "Mario", jefe: "gama" },
];

export function integrante(usuario: string | undefined) {
  if (!usuario) return null;
  const limpio = normalizarUsuario(usuario);
  return EQUIPO.find((persona) => persona.usuario === limpio) ?? null;
}
