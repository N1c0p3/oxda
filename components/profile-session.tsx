"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { UserRound } from "lucide-react";
import { canAccessPath, getProfile, homePath, type AppProfile, type ProfileId } from "@/lib/profiles";

/** Quién entró, cuando tiene ficha propia (los vendedores). */
export type Persona = { usuario: string; nombre: string; asesor: string };

type ProfileContextValue = {
  profile: AppProfile;
  persona: Persona | null;
  cerrarSesion: () => Promise<void>;
  respaldo: boolean;
};

const ProfileContext = createContext<ProfileContextValue | null>(null);

function irAlLogin() {
  window.location.assign("/login");
}

export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<AppProfile | null>(null);
  const [respaldo, setRespaldo] = useState(false);
  const [persona, setPersona] = useState<Persona | null>(null);

  useEffect(() => {
    fetch("/api/auth/sesion", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Sesión no válida");
        const { perfil, respaldo: deRespaldo, persona: quien } = (await response.json()) as {
          perfil: ProfileId;
          respaldo?: boolean;
          persona?: Persona | null;
        };
        setRespaldo(deRespaldo === true);
        const encontrado = getProfile(perfil);
        if (!encontrado) throw new Error("Perfil no válido");
        setPersona(quien ?? null);
        // Con ficha propia, el menú y los saludos llevan su nombre en lugar del del perfil.
        setProfile(quien ? {
          ...encontrado,
          name: quien.nombre,
          initials: quien.nombre.split(/\s+/).slice(0, 2).map((parte) => parte[0]).join("").toUpperCase(),
        } : encontrado);
      })
      .catch(irAlLogin);
  }, []);

  const cerrarSesion = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    irAlLogin();
  };

  if (!profile) {
    return <div className="profile-loading">Preparando OXDA…</div>;
  }

  return (
    <ProfileContext.Provider value={{ profile, persona, cerrarSesion, respaldo }}>
      <ProfileAccessGuard>{children}</ProfileAccessGuard>
    </ProfileContext.Provider>
  );
}

function ProfileAccessGuard({ children }: { children: React.ReactNode }) {
  const { profile } = useProfile();
  const pathname = usePathname();
  const router = useRouter();
  const allowed = canAccessPath(profile, pathname);

  useEffect(() => {
    if (!allowed) router.replace(homePath(profile));
  }, [allowed, router, profile]);

  if (!allowed) {
    return (
      <div className="profile-loading">
        <UserRound size={20} aria-hidden="true" />
        Abriendo la vista de {profile.department}…
      </div>
    );
  }

  return children;
}

export function useProfile() {
  const context = useContext(ProfileContext);
  if (!context) throw new Error("useProfile debe utilizarse dentro de ProfileProvider");
  return context;
}
