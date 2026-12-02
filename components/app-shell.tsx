"use client";

import { usePathname } from "next/navigation";
import Nav from "@/components/nav";
import { ProfileProvider, useProfile } from "@/components/profile-session";
import { GlobalZoneFilter, ZoneProvider } from "@/components/zone-filter";

function AvisoRespaldo() {
  const { respaldo } = useProfile();
  if (!respaldo) return null;
  return (
    <div className="alert alert-error" role="status" style={{ marginBottom: 14 }}>
      Entraste con la contraseña de respaldo porque la base de datos no responde. Las pantallas que dependen de ella no mostrarán datos hasta que vuelva.
    </div>
  );
}

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/login") return children;

  return (
    <ProfileProvider>
      <ZoneProvider>
        <div className="shell" style={{ position: "relative", zIndex: 1 }}>
          <Nav />
          <div className="main">
            <GlobalZoneFilter />
            <AvisoRespaldo />
            {children}
          </div>
        </div>
      </ZoneProvider>
    </ProfileProvider>
  );
}
