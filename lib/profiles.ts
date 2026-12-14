export type ProfileId = "contador" | "logistica" | "ventas" | "vendedor" | "direccion";

export type AppProfile = {
  id: ProfileId;
  name: string;
  department: string;
  initials: string;
  description: string;
  allowedRoutes: string[];
};

export type NavIcon =
  | "dashboard"
  | "inventory"
  | "transit"
  | "production"
  | "sales"
  | "orders"
  | "crm"
  | "clients"
  | "receivables"
  | "budget"
  | "shipping"
  | "prediction"
  | "costing"
  | "payables"
  | "finance"
  | "analytics"
  | "maggie"
  | "erp";

export type NavSection = {
  label: string;
  links: Array<{ href: string; label: string; icon: NavIcon }>;
};

export const NAV_SECTIONS: NavSection[] = [
  {
    label: "Principal",
    links: [
      { href: "/dashboard", label: "Mi dashboard", icon: "dashboard" },
      { href: "/maggie", label: "Maggie", icon: "maggie" },
    ],
  },
  {
    label: "Operación",
    links: [
      { href: "/inventarios/reporte", label: "Centro de Inventarios", icon: "inventory" },
      { href: "/inventarios/transito", label: "Inventario en tránsito", icon: "transit" },
      { href: "/produccion", label: "Producción", icon: "production" },
      { href: "/logistica", label: "Envíos y seguimiento", icon: "shipping" },
      { href: "/logistica/prediccion", label: "Logística y predicción", icon: "prediction" },
    ],
  },
  {
    label: "Comercial",
    links: [
      { href: "/ventas/reporte", label: "Salón de Ventas", icon: "sales" },
      { href: "/ventas", label: "Pedidos y picking", icon: "orders" },
      { href: "/crm", label: "Prospectos y CRM", icon: "crm" },
      { href: "/clientes", label: "Clientes por vendedor", icon: "clients" },
      { href: "/cobranza", label: "Cartera de clientes", icon: "receivables" },
      { href: "/presupuestos/zona-producto", label: "Presupuestos", icon: "budget" },
    ],
  },
  {
    label: "Finanzas",
    links: [
      { href: "/costeo", label: "Costeo y precios", icon: "costing" },
      { href: "/cuentas-por-pagar", label: "Cuentas por pagar", icon: "payables" },
      { href: "/ia", label: "Análisis financiero", icon: "finance" },
    ],
  },
  {
    label: "Inteligencia",
    links: [
      { href: "/analisis", label: "Análisis avanzado", icon: "analytics" },
      { href: "/estadisticas", label: "Estadísticas", icon: "analytics" },
    ],
  },
  {
    label: "Administración",
    links: [
      { href: "/telegram", label: "Vinculación de Maggie", icon: "maggie" },
      { href: "/contpaqi", label: "CONTPAQi", icon: "erp" },
    ],
  },
];

const ACCOUNTING_ROUTES = [
  "/dashboard",
  "/maggie",
  "/ventas/reporte",
  "/cobranza",
  "/presupuestos/zona-producto",
  "/costeo",
  "/cuentas-por-pagar",
  "/ia",
];

const LOGISTICS_ROUTES = [
  "/dashboard",
  "/maggie",
  "/inventarios/reporte",
  "/inventarios/transito",
  "/ventas",
  "/logistica",
  "/logistica/prediccion",
];

const SALES_ROUTES = [
  "/dashboard",
  "/maggie",
  "/ventas/reporte",
  "/ventas",
  "/crm",
  "/clientes",
  "/cobranza",
  "/presupuestos/zona-producto",
  "/logistica",
];

// Por ahora los vendedores solo usan el CRM. Pedidos, cartera y su dashboard ya filtran por
// vendedor; para abrírselos basta con agregar "/dashboard", "/ventas" y "/cobranza" aquí y en
// API_VENDEDOR de proxy.ts.
const SELLER_ROUTES = ["/crm"];

const ALL_ROUTES = NAV_SECTIONS.flatMap((section) => section.links.map((link) => link.href));
const DIRECTION_OPERATIONAL_ROUTES = [
  "/inventarios",
  "/inventarios/almacenes",
  "/ventas/vs-presupuesto",
  "/pipeline",
  "/resumen",
];
const KNOWN_ROUTES = [...ALL_ROUTES, ...DIRECTION_OPERATIONAL_ROUTES];

export const PROFILES: AppProfile[] = [
  {
    id: "contador",
    name: "Juan",
    department: "Contabilidad",
    initials: "JU",
    description: "Cartera, facturación, costos, comisiones y análisis financiero.",
    allowedRoutes: ACCOUNTING_ROUTES,
  },
  {
    id: "logistica",
    name: "Ángeles",
    department: "Logística y distribución",
    initials: "AN",
    description: "Inventarios, pedidos por preparar, embarques, rutas y reabasto.",
    allowedRoutes: LOGISTICS_ROUTES,
  },
  {
    id: "ventas",
    name: "Gama",
    department: "Ventas",
    initials: "GA",
    description: "Resultados comerciales, pedidos, prospectos, cartera y metas.",
    allowedRoutes: SALES_ROUTES,
  },
  {
    id: "vendedor",
    name: "Vendedor",
    department: "Ventas · equipo de Gama",
    initials: "VE",
    description: "Sus prospectos, pedidos y cartera de clientes.",
    allowedRoutes: SELLER_ROUTES,
  },
  {
    id: "direccion",
    name: "Dirección",
    department: "Dirección general",
    initials: "DG",
    description: "Resumen ejecutivo inicial y acceso completo a la operación.",
    allowedRoutes: KNOWN_ROUTES,
  },
];

export function getProfile(profileId: ProfileId | null) {
  return PROFILES.find((profile) => profile.id === profileId) ?? null;
}

/** Maggie aún no limita los prospectos por vendedor; solo se vincula con perfiles que la tienen. */
export const PROFILES_CON_MAGGIE = PROFILES.filter((profile) => profile.allowedRoutes.includes("/maggie"));

export function getMaggieProfile(profileId: ProfileId | null) {
  return PROFILES_CON_MAGGIE.find((profile) => profile.id === profileId) ?? null;
}

/** Pantalla de inicio: el dashboard, o la primera pantalla del perfil si no lo tiene. */
export function homePath(profile: AppProfile) {
  return profile.allowedRoutes.includes("/dashboard") ? "/dashboard" : profile.allowedRoutes[0] ?? "/dashboard";
}

export function canAccessPath(profile: AppProfile, pathname: string) {
  if (pathname === "/") return true;
  const knownRoute = KNOWN_ROUTES
    .slice()
    .sort((a, b) => b.length - a.length)
    .find((route) => pathname === route || pathname.startsWith(`${route}/`));
  return knownRoute ? profile.allowedRoutes.includes(knownRoute) : false;
}
