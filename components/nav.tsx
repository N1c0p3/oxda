"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ComponentType } from "react";
import {
  BarChart3,
  Boxes,
  BrainCircuit,
  Calculator,
  DatabaseZap,
  ChartNoAxesCombined,
  CircleDollarSign,
  CreditCard,
  Factory,
  Handshake,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageOpen,
  Ship,
  ShoppingCart,
  Target,
  Truck,
  UsersRound,
  X,
} from "lucide-react";
import MaggieLogo from "./maggie-logo";
import { useProfile } from "./profile-session";
import ThemeToggle from "./theme-toggle";
import { NAV_SECTIONS, type NavIcon, type ProfileId } from "@/lib/profiles";

const ICONS: Record<NavIcon, ComponentType<{ className?: string; size?: number; "aria-hidden"?: "true" }>> = {
  dashboard: LayoutDashboard,
  inventory: Boxes,
  transit: PackageOpen,
  production: Factory,
  sales: BarChart3,
  orders: ShoppingCart,
  crm: Handshake,
  clients: UsersRound,
  receivables: CircleDollarSign,
  budget: Target,
  shipping: Truck,
  prediction: Ship,
  costing: Calculator,
  payables: CreditCard,
  finance: ChartNoAxesCombined,
  analytics: BrainCircuit,
  maggie: MaggieLogo,
  erp: DatabaseZap,
};

// En celular, la barra inferior lleva lo que más usa cada perfil; el resto queda en "Más".
const ACCESOS_RAPIDOS: Record<ProfileId, string[]> = {
  contador: ["/dashboard", "/ventas/reporte", "/cobranza", "/cuentas-por-pagar"],
  logistica: ["/dashboard", "/inventarios/reporte", "/ventas", "/logistica"],
  ventas: ["/dashboard", "/crm", "/ventas", "/cobranza"],
  vendedor: ["/dashboard", "/crm", "/ventas", "/cobranza"],
  direccion: ["/dashboard", "/ventas/reporte", "/inventarios/reporte", "/crm"],
};

const NOMBRE_CORTO: Record<string, string> = {
  "/dashboard": "Inicio",
  "/ventas/reporte": "Ventas",
  "/cobranza": "Cartera",
  "/cuentas-por-pagar": "Pagos",
  "/inventarios/reporte": "Inventario",
  "/ventas": "Pedidos",
  "/logistica": "Envíos",
  "/crm": "CRM",
};

export default function Nav() {
  const [abierto, setAbierto] = useState(false);
  const pathname = usePathname();
  const { profile, cerrarSesion } = useProfile();
  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    links: section.links.filter((link) => profile.allowedRoutes.includes(link.href)),
  })).filter((section) => section.links.length > 0);
  const activeHref = sections
    .flatMap((section) => section.links)
    .slice()
    .sort((a, b) => b.href.length - a.href.length)
    .find((link) => pathname === link.href || pathname.startsWith(`${link.href}/`))?.href;
  const enlaces = sections.flatMap((section) => section.links);
  const actual = enlaces.find((link) => link.href === activeHref);
  const rapidos = ACCESOS_RAPIDOS[profile.id]
    .map((href) => enlaces.find((link) => link.href === href))
    .filter((link): link is (typeof enlaces)[number] => Boolean(link));

  // Con el menú abierto en el celular, la página de atrás no se desplaza y Esc lo cierra.
  useEffect(() => {
    document.body.classList.toggle("nav-abierto", abierto);
    if (!abierto) return;
    const alTeclear = (evento: KeyboardEvent) => { if (evento.key === "Escape") setAbierto(false); };
    window.addEventListener("keydown", alTeclear);
    return () => {
      window.removeEventListener("keydown", alTeclear);
      document.body.classList.remove("nav-abierto");
    };
  }, [abierto]);

  const cerrar = () => setAbierto(false);

  return (
    <>
    <header className="movil-barra">
      <button type="button" className="movil-boton" aria-label="Abrir menú" aria-expanded={abierto} aria-controls="menu-principal" onClick={() => setAbierto(true)}>
        <Menu size={22} aria-hidden="true" />
      </button>
      <Link href="/dashboard" className="movil-marca" aria-label="Ir al inicio">OX</Link>
      <div className="movil-titulo">
        <strong>{actual?.label ?? "OXDA"}</strong>
        <small>{profile.name} · {profile.department}</small>
      </div>
    </header>

    {abierto && <div className="nav-capa" onClick={cerrar} aria-hidden="true" />}

    <nav id="menu-principal" className={`sidebar${abierto ? " abierto" : ""}`} aria-label="Menú principal">
      <button type="button" className="sidebar-cerrar" aria-label="Cerrar menú" onClick={cerrar}>
        <X size={20} aria-hidden="true" />
      </button>
      <div className="sidebar-brand">
        <span className="sidebar-brand-logo">OXDA</span>
        <span className="sidebar-brand-sub">Sistema de Gestión</span>
      </div>

      <div className="sidebar-profile">
        <span className="sidebar-profile-avatar">{profile.initials}</span>
        <span>
          <strong>{profile.name}</strong>
          <small>{profile.department}</small>
        </span>
      </div>

      {sections.map((section) => (
        <div key={section.label} className="sidebar-section">
          <p className="sidebar-section-label">{section.label}</p>
          {section.links.map((link) => {
            const Icon = ICONS[link.icon];
            return (
              <Link
                key={link.href}
                href={link.href}
                className={`sidebar-link${activeHref === link.href ? " active" : ""}`}
                aria-current={activeHref === link.href ? "page" : undefined}
                onClick={cerrar}
              >
                <Icon className="sidebar-icon" size={17} aria-hidden="true" />
                {link.label}
              </Link>
            );
          })}
        </div>
      ))}

      <div style={{ flex: 1 }} />

      <div className="sidebar-actions">
        <button type="button" className="sidebar-switch-profile" onClick={() => void cerrarSesion()}>
          <LogOut size={16} aria-hidden="true" />
          Cerrar sesión
        </button>
        <p className="sidebar-section-label">Apariencia</p>
        <ThemeToggle />
      </div>
    </nav>

    <nav className="movil-pestanas" aria-label="Accesos rápidos">
      {rapidos.map((link) => {
        const Icon = ICONS[link.icon];
        return (
          <Link key={link.href} href={link.href} className={activeHref === link.href ? "activa" : ""} aria-current={activeHref === link.href ? "page" : undefined}>
            <Icon size={21} aria-hidden="true" />
            <span>{NOMBRE_CORTO[link.href] ?? link.label}</span>
          </Link>
        );
      })}
      <button type="button" onClick={() => setAbierto(true)} aria-label="Más secciones" aria-expanded={abierto} aria-controls="menu-principal">
        <Menu size={21} aria-hidden="true" />
        <span>Más</span>
      </button>
    </nav>
    </>
  );
}
