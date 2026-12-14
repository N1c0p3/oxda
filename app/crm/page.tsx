"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  CalendarClock,
  CalendarDays,
  ClipboardList,
  Contact,
  Download,
  GripVertical,
  KanbanSquare,
  List,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquarePlus,
  Package,
  Pencil,
  Phone,
  Plus,
  Save,
  Search,
  Store,
  Trash2,
  UserCircle,
  X,
} from "lucide-react";
import BuscadorOpciones from "@/components/buscador-opciones";
import { useProfile } from "@/components/profile-session";
import { OXDA_ZONES, useZone } from "@/components/zone-filter";

/* ---------- Tipos ---------- */
type Seguimiento = {
  id: string;
  fecha: string;
  tipo: "llamada" | "visita" | "correo" | "whatsapp" | "propuesta" | "otro";
  comentario: string;
  proximaAccion?: string;
  fechaProxima?: string;
};

type Etapa = "nuevo" | "contactado" | "propuesta" | "negociacion" | "recuperacion" | "cerrado" | "perdido";

type Prospecto = {
  id: string;
  fecha: string;
  asesor: string;
  canal: string;
  nombreProspecto: string;
  cargoProspecto: string;
  nombreNegocio: string;
  municipio: string;
  estado: string;
  contacto1: string;
  contacto2: string;
  correo: string;
  productoInteres?: string;
  productoInteresId?: string;
  zona: string;
  etapa: Etapa;
  notas?: string;
  seguimientos: Seguimiento[];
  creadoEn: string;
};

type Vista = "embudo" | "lista" | "agenda";
type Aviso = { tipo: "ok" | "error"; text: string; deshacer?: () => void };

const ETAPAS: Etapa[] = ["nuevo", "contactado", "propuesta", "negociacion", "recuperacion", "cerrado", "perdido"];

const ETAPA_LABEL: Record<Etapa, string> = {
  nuevo: "Nuevo",
  contactado: "Contactado",
  propuesta: "Propuesta",
  negociacion: "Negociación",
  recuperacion: "Recuperación",
  cerrado: "Cerrado",
  perdido: "Perdido",
};

const ETAPA_COLOR: Record<Etapa, string> = {
  nuevo: "#64748b",
  contactado: "#0ea5e9",
  propuesta: "#8b5cf6",
  negociacion: "#f59e0b",
  recuperacion: "#ec4899",
  cerrado: "#16a34a",
  perdido: "#e63946",
};

const ETAPA_AYUDA: Record<Etapa, string> = {
  nuevo: "Recién capturados",
  contactado: "Ya hubo primer contacto",
  propuesta: "Cotización enviada",
  negociacion: "Ajustando condiciones",
  recuperacion: "Clientes por reactivar",
  cerrado: "Ganados",
  perdido: "Sin interés por ahora",
};

const CANALES = ["Llamada", "Visita", "WhatsApp", "Correo", "Redes sociales", "Referido", "Evento / feria", "Otro"];
const ASESORES = ["Mario", "Gabriela", "Antonio", "Gilberto", "Diego", "Gamaliel", "Adolfo", "Otro"];

type CatalogProduct = {
  id: number;
  code: string;
  product: string;
  category: string;
  availability: string;
  active: boolean;
};

const TIPOS_SEGUIMIENTO: Seguimiento["tipo"][] = ["llamada", "visita", "correo", "whatsapp", "propuesta", "otro"];

const STORAGE_KEY = "oxda-crm-prospectos";

function fmtDate(iso?: string) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("es-MX", { dateStyle: "medium" });
}

function fmtCorta(iso: string) {
  return new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
}

/** Fecha local AAAA-MM-DD; con toISOString, después de las 6 p. m. ya sería mañana. */
function hoyISO() {
  return new Date().toLocaleDateString("en-CA");
}

function iniciales(nombre: string) {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((parte) => parte[0]).join("").toUpperCase() || "?";
}

function soloDigitos(valor: string) {
  return valor.replace(/\D/g, "");
}

/** El seguimiento más reciente por fecha; la API no garantiza el orden. */
function ultimoSeguimiento(p: Prospecto) {
  return [...p.seguimientos].sort((a, b) => b.fecha.localeCompare(a.fecha))[0];
}

type EstadoAccion = { fecha: string; accion: string; estado: "vencida" | "hoy" | "proxima" } | null;

function proximaAccion(p: Prospecto): EstadoAccion {
  const ultimo = ultimoSeguimiento(p);
  if (!ultimo?.fechaProxima) return null;
  const hoy = hoyISO();
  const fecha = ultimo.fechaProxima.slice(0, 10);
  return { fecha, accion: ultimo.proximaAccion ?? "", estado: fecha < hoy ? "vencida" : fecha === hoy ? "hoy" : "proxima" };
}

const ESTADO_ACCION_TEXTO = { vencida: "Vencida", hoy: "Hoy", proxima: "Próxima" } as const;
const etapaAbierta = (etapa: Etapa) => etapa !== "cerrado" && etapa !== "perdido";

/** Arrastre con el dedo en curso; vive en un ref para no volver a renderizar en cada movimiento. */
type ArrastreTactil = {
  id: string;
  tarjeta: HTMLElement;
  inicioX: number;
  inicioY: number;
  x: number;
  y: number;
  activo: boolean;
  temporizador: number;
  cuadro: number;
  fantasma: HTMLElement | null;
  desfaseX: number;
  desfaseY: number;
  etapa: Etapa | null;
};

const PANTALLA_TACTIL = "(pointer: coarse)";
function suscribirPuntero(avisar: () => void) {
  const consulta = window.matchMedia(PANTALLA_TACTIL);
  consulta.addEventListener("change", avisar);
  return () => consulta.removeEventListener("change", avisar);
}

/* ---------- Componente ---------- */
export default function CrmPage() {
  const { zone } = useZone();
  // Un vendedor solo trabaja sus prospectos: el servidor ya los filtra y aquí se fija el asesor.
  const asesorPropio = useProfile().persona?.asesor ?? null;
  const [vista, setVista] = useState<Vista>("embudo");
  const [prospectos, setProspectos] = useState<Prospecto[]>([]);
  const [cargado, setCargado] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const [filtroEtapa, setFiltroEtapa] = useState<Etapa | "todas">("todas");
  const [filtroAsesor, setFiltroAsesor] = useState("todos");
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<CatalogProduct[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);

  const [detalleId, setDetalleId] = useState<string | null>(null);
  const [formAbierto, setFormAbierto] = useState(false);
  const [editando, setEditando] = useState<Prospecto | null>(null);
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const [sobreEtapa, setSobreEtapa] = useState<Etapa | null>(null);
  const tableroRef = useRef<HTMLDivElement>(null);
  const toque = useRef<ArrastreTactil | null>(null);
  const evitarClic = useRef(false);
  // En pantallas táctiles el arrastre nativo se apaga: iOS lo dispara a medias y choca con el del dedo.
  const arrastreNativo = useSyncExternalStore(suscribirPuntero, () => !window.matchMedia(PANTALLA_TACTIL).matches, () => true);

  const formInicial: Prospecto = useMemo(
    () => ({
      id: "",
      fecha: hoyISO(),
      asesor: asesorPropio ?? ASESORES[0],
      canal: CANALES[0],
      nombreProspecto: "",
      cargoProspecto: "",
      nombreNegocio: "",
      municipio: "",
      estado: "",
      contacto1: "",
      contacto2: "",
      correo: "",
      productoInteres: "",
      productoInteresId: "",
      zona: zone === "TODAS" ? "GDL" : zone,
      etapa: "nuevo",
      notas: "",
      seguimientos: [],
      creadoEn: "",
    }),
    [zone, asesorPropio]
  );

  const [form, setForm] = useState<Prospecto>(formInicial);
  const segInicial = { fecha: hoyISO(), tipo: "llamada" as Seguimiento["tipo"], comentario: "", proximaAccion: "", fechaProxima: "" };
  const [formSeg, setFormSeg] = useState(segInicial);

  const detalle = prospectos.find((p) => p.id === detalleId) ?? null;

  // "Deshacer" se ejecuta después; necesita la lista vigente, no la del momento del aviso.
  const prospectosRef = useRef(prospectos);
  useEffect(() => {
    prospectosRef.current = prospectos;
  }, [prospectos]);

  /* Cargar desde Supabase */
  useEffect(() => {
    fetch("/api/v1/crm/prospectos")
      .then((res) => res.json())
      .then((data: { items?: Prospecto[] }) => setProspectos(data.items ?? []))
      .catch(() => setProspectos([]))
      .finally(() => setCargado(true));
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/productos", { cache: "no-store" })
      .then(async (res) => {
        const data = await res.json() as { items?: CatalogProduct[]; error?: string };
        if (!res.ok) throw new Error(data.error ?? "No fue posible cargar el catálogo");
        if (active) setCatalogProducts((data.items ?? []).filter((product) => product.active));
      })
      .catch(() => {
        if (active) setCatalogProducts([]);
      })
      .finally(() => {
        if (active) setCatalogLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!cargado) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prospectos));
  }, [prospectos, cargado]);

  // Esc cierra la ventana o el panel abierto.
  useEffect(() => {
    const alTeclear = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape") return;
      if (formAbierto) cerrarFormulario();
      else if (detalleId) setDetalleId(null);
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  });

  useEffect(() => {
    if (!aviso) return;
    const temporizador = setTimeout(() => setAviso(null), aviso.deshacer ? 6000 : 3500);
    return () => clearTimeout(temporizador);
  }, [aviso]);

  function mostrarMsg(text: string, tipo: "ok" | "error" = "ok", deshacer?: () => void) {
    setAviso({ tipo, text, deshacer });
  }

  function resetForm() {
    setForm(formInicial);
    setEditando(null);
  }

  function abrirNuevo() {
    resetForm();
    setFormAbierto(true);
  }

  function cerrarFormulario() {
    setFormAbierto(false);
    resetForm();
  }

  async function guardarProspecto(e: React.FormEvent) {
    e.preventDefault();
    if (!form.nombreProspecto.trim() || !form.nombreNegocio.trim() || !form.contacto1.trim()) {
      mostrarMsg("Nombre del prospecto, negocio y número de contacto son obligatorios.", "error");
      return;
    }
    const phone = soloDigitos(form.contacto1);
    const secondaryPhone = soloDigitos(form.contacto2);
    if (phone.length !== 10 || /^(\d)\1{9}$/.test(phone) || ["1234567890", "0123456789", "0000000000"].includes(phone)) {
      mostrarMsg("El número principal parece inválido o posiblemente falso. Captura 10 dígitos válidos.", "error");
      return;
    }
    if (secondaryPhone && (secondaryPhone.length !== 10 || secondaryPhone === phone)) {
      mostrarMsg("El contacto alternativo es inválido o está repetido.", "error");
      return;
    }
    const duplicate = prospectos.find((item) =>
      item.id !== editando?.id &&
      ([item.contacto1, item.contacto2].map(soloDigitos).includes(phone) ||
        (secondaryPhone && [item.contacto1, item.contacto2].map(soloDigitos).includes(secondaryPhone)) ||
        item.nombreNegocio.trim().toUpperCase() === form.nombreNegocio.trim().toUpperCase())
    );
    if (duplicate) {
      mostrarMsg(`No se creó el registro: coincide con ${duplicate.nombreNegocio} (${duplicate.contacto1}).`, "error");
      return;
    }

    const selectedProduct = catalogProducts.find((product) => String(product.id) === form.productoInteresId);
    const formToSave = {
      ...form,
      productoInteres: selectedProduct ? `${selectedProduct.code} · ${selectedProduct.product}` : form.productoInteres,
    };

    try {
      if (editando) {
        // Un producto anterior al catálogo no tiene ID: sin ID, la API lo borraría al guardar.
        const conservarProductoAnterior = !formToSave.productoInteresId && Boolean(formToSave.productoInteres);
        const res = await fetch(`/api/v1/crm/prospectos/${editando.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...formToSave,
            id: editando.id,
            productoInteresId: conservarProductoAnterior ? undefined : formToSave.productoInteresId,
          }),
        });
        if (!res.ok) throw new Error("Error al actualizar");
        setProspectos((prev) => prev.map((p) => (p.id === editando.id ? { ...formToSave, id: editando.id, creadoEn: editando.creadoEn, seguimientos: editando.seguimientos } : p)));
        mostrarMsg("Prospecto actualizado.");
      } else {
        const res = await fetch("/api/v1/crm/prospectos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(formToSave),
        });
        if (!res.ok) throw new Error("Error al guardar");
        const created = await res.json();
        const newProspecto: Prospecto = { ...formToSave, id: String(created.id), creadoEn: new Date().toISOString(), seguimientos: [] };
        setProspectos((prev) => [newProspecto, ...prev]);
        mostrarMsg("Prospecto capturado correctamente.");
      }
      cerrarFormulario();
    } catch {
      mostrarMsg("No se pudo guardar en Supabase.", "error");
    }
  }

  async function eliminarProspecto(id: string) {
    if (!confirm("¿Eliminar este prospecto y todo su seguimiento?")) return;
    try {
      const res = await fetch(`/api/v1/crm/prospectos/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Error al eliminar");
      setProspectos((prev) => prev.filter((p) => p.id !== id));
      if (detalleId === id) setDetalleId(null);
      mostrarMsg("Prospecto eliminado.");
    } catch {
      mostrarMsg("No se pudo eliminar en Supabase.", "error");
    }
  }

  function abrirEditar(p: Prospecto) {
    setForm(p);
    setEditando(p);
    setFormAbierto(true);
  }

  function abrirDetalle(p: Prospecto) {
    setFormSeg(segInicial);
    setDetalleId(p.id);
  }

  /** Cambia la etapa al instante y la guarda; si falla, regresa a la anterior. */
  async function moverEtapa(id: string, etapa: Etapa) {
    const prospecto = prospectosRef.current.find((p) => p.id === id);
    if (!prospecto || prospecto.etapa === etapa) return;
    const anterior = prospecto.etapa;
    setProspectos((prev) => prev.map((p) => (p.id === id ? { ...p, etapa } : p)));
    try {
      const res = await fetch(`/api/v1/crm/prospectos/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ etapa }),
      });
      if (!res.ok) throw new Error("Error al mover");
      mostrarMsg(`${prospecto.nombreNegocio} pasó a ${ETAPA_LABEL[etapa]}.`, "ok", () => void moverEtapa(id, anterior));
    } catch {
      setProspectos((prev) => prev.map((p) => (p.id === id ? { ...p, etapa: anterior } : p)));
      mostrarMsg("No se pudo cambiar la etapa. Intenta de nuevo.", "error");
    }
  }

  const moverEtapaRef = useRef(moverEtapa);
  useEffect(() => {
    moverEtapaRef.current = moverEtapa;
  });

  // Los navegadores móviles no disparan el drag and drop nativo con el dedo, así que el embudo
  // lo resuelve aparte: mantener presionada la tarjeta, arrastrarla y soltarla en otra columna.
  const hayTablero = cargado && prospectos.length > 0 && vista === "embudo";
  useEffect(() => {
    const tablero = tableroRef.current;
    if (!hayTablero || !tablero) return;

    const etapaBajo = (x: number, y: number) =>
      (document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-etapa]")?.dataset.etapa as Etapa | undefined) ?? null;

    const seguirDedo = () => {
      const t = toque.current;
      if (!t?.fantasma) return;
      t.fantasma.style.transform = `translate(${t.x - t.desfaseX}px, ${t.y - t.desfaseY}px) rotate(2deg)`;
      const etapa = etapaBajo(t.x, t.y);
      if (etapa !== t.etapa) {
        t.etapa = etapa;
        setSobreEtapa(etapa);
      }
    };

    // Cerca de los bordes recorre el tablero, la columna o la página para alcanzar etapas fuera de vista.
    const desplazar = () => {
      const t = toque.current;
      if (!t?.activo) return;
      const caja = tablero.getBoundingClientRect();
      if (t.x < caja.left + 48) tablero.scrollLeft -= 14;
      else if (t.x > caja.right - 48) tablero.scrollLeft += 14;
      const cuerpo = document.elementFromPoint(t.x, t.y)?.closest<HTMLElement>(".crm-columna-cuerpo");
      if (cuerpo) {
        const c = cuerpo.getBoundingClientRect();
        if (t.y < c.top + 40) cuerpo.scrollTop -= 10;
        else if (t.y > c.bottom - 40) cuerpo.scrollTop += 10;
      }
      if (t.y < 90) window.scrollBy(0, -12);
      else if (t.y > window.innerHeight - 110) window.scrollBy(0, 12);
      seguirDedo();
      t.cuadro = requestAnimationFrame(desplazar);
    };

    const terminar = (soltar: boolean) => {
      const t = toque.current;
      if (!t) return;
      toque.current = null;
      clearTimeout(t.temporizador);
      cancelAnimationFrame(t.cuadro);
      document.removeEventListener("touchend", alSoltar);
      document.removeEventListener("touchcancel", alCancelar);
      if (!t.activo) return;
      t.fantasma?.remove();
      tablero.classList.remove("arrastre-tactil");
      setArrastrando(null);
      setSobreEtapa(null);
      // El navegador manda un clic al levantar el dedo; sin esto abriría el detalle.
      evitarClic.current = true;
      window.setTimeout(() => { evitarClic.current = false; }, 400);
      if (soltar && t.etapa) void moverEtapaRef.current(t.id, t.etapa);
    };
    const alSoltar = () => terminar(true);
    const alCancelar = () => terminar(false);

    const activar = () => {
      const t = toque.current;
      if (!t) return;
      const caja = t.tarjeta.getBoundingClientRect();
      const fantasma = t.tarjeta.cloneNode(true) as HTMLElement;
      fantasma.classList.add("crm-fantasma");
      fantasma.removeAttribute("tabindex");
      fantasma.setAttribute("aria-hidden", "true");
      fantasma.style.width = `${caja.width}px`;
      document.body.appendChild(fantasma);
      t.desfaseX = t.x - caja.left;
      t.desfaseY = t.y - caja.top;
      t.fantasma = fantasma;
      t.activo = true;
      tablero.classList.add("arrastre-tactil");
      setArrastrando(t.id);
      navigator.vibrate?.(15);
      seguirDedo();
      t.cuadro = requestAnimationFrame(desplazar);
    };

    const alTocar = (evento: TouchEvent) => {
      terminar(false);
      if (evento.touches.length !== 1) return;
      const objetivo = evento.target as HTMLElement;
      const tarjeta = objetivo.closest<HTMLElement>(".crm-tarjeta[data-id]");
      if (!tarjeta?.dataset.id || objetivo.closest("select, button, a, input, textarea")) return;
      const { clientX: x, clientY: y } = evento.touches[0];
      toque.current = {
        id: tarjeta.dataset.id, tarjeta, inicioX: x, inicioY: y, x, y, activo: false,
        temporizador: window.setTimeout(activar, 300), cuadro: 0, fantasma: null, desfaseX: 0, desfaseY: 0, etapa: null,
      };
      document.addEventListener("touchend", alSoltar);
      document.addEventListener("touchcancel", alCancelar);
    };

    const alMover = (evento: TouchEvent) => {
      const t = toque.current;
      if (!t) return;
      const { clientX: x, clientY: y } = evento.touches[0];
      t.x = x;
      t.y = y;
      // Si el dedo se mueve antes de tiempo es un scroll normal y se suelta la tarjeta.
      if (!t.activo) {
        if (Math.hypot(x - t.inicioX, y - t.inicioY) > 10) terminar(false);
        return;
      }
      evento.preventDefault();
      seguirDedo();
    };

    tablero.addEventListener("touchstart", alTocar, { passive: true });
    // No pasivo: es la única forma de impedir que la página se desplace mientras se arrastra.
    tablero.addEventListener("touchmove", alMover, { passive: false });
    return () => {
      terminar(false);
      tablero.removeEventListener("touchstart", alTocar);
      tablero.removeEventListener("touchmove", alMover);
    };
  }, [hayTablero]);

  async function agregarSeguimiento(e: React.FormEvent) {
    e.preventDefault();
    if (!detalle) return;
    if (!formSeg.comentario.trim()) {
      mostrarMsg("Escribe un comentario del seguimiento.", "error");
      return;
    }

    try {
      const res = await fetch(`/api/v1/crm/prospectos/${detalle.id}/seguimientos`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formSeg),
      });
      if (!res.ok) throw new Error("Error al guardar seguimiento");
      const seg: Seguimiento = await res.json();
      setProspectos((prev) => prev.map((p) => (p.id === detalle.id ? { ...p, seguimientos: [seg, ...p.seguimientos] } : p)));
      setFormSeg(segInicial);
      mostrarMsg("Seguimiento registrado.");
    } catch {
      mostrarMsg("No se pudo guardar el seguimiento.", "error");
    }
  }

  async function eliminarSeguimiento(segId: string) {
    if (!detalle) return;
    if (!confirm("¿Eliminar este seguimiento?")) return;
    try {
      const res = await fetch(`/api/v1/crm/prospectos/${detalle.id}/seguimientos?segId=${segId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Error al eliminar");
      setProspectos((prev) => prev.map((p) => (p.id === detalle.id ? { ...p, seguimientos: p.seguimientos.filter((s) => s.id !== segId) } : p)));
    } catch {
      mostrarMsg("No se pudo eliminar el seguimiento.", "error");
    }
  }

  const enZona = useMemo(() => prospectos.filter((p) => zone === "TODAS" || p.zona === zone), [prospectos, zone]);

  // La búsqueda y el asesor aplican a todas las vistas; la etapa solo a la lista.
  const visibles = useMemo(() => {
    const term = busqueda.toLowerCase().trim();
    return enZona
      .filter((p) => filtroAsesor === "todos" || p.asesor === filtroAsesor)
      .filter((p) =>
        !term ||
        [p.nombreProspecto, p.nombreNegocio, p.municipio, p.estado, p.asesor, p.correo, p.contacto1, p.productoInteres ?? ""]
          .some((campo) => campo.toLowerCase().includes(term))
      )
      .sort((a, b) => new Date(b.creadoEn).getTime() - new Date(a.creadoEn).getTime());
  }, [enZona, busqueda, filtroAsesor]);

  const prospectosFiltrados = useMemo(
    () => visibles.filter((p) => (filtroEtapa === "todas" ? true : p.etapa === filtroEtapa)),
    [visibles, filtroEtapa]
  );

  const porEtapa = useMemo(() => {
    const grupos = Object.fromEntries(ETAPAS.map((etapa) => [etapa, [] as Prospecto[]])) as Record<Etapa, Prospecto[]>;
    for (const p of visibles) grupos[p.etapa]?.push(p);
    return grupos;
  }, [visibles]);

  const totales = useMemo(() => {
    const cuenta = (etapa: Etapa) => enZona.filter((p) => p.etapa === etapa).length;
    const acciones = enZona.filter((p) => etapaAbierta(p.etapa)).map(proximaAccion);
    const cerrado = cuenta("cerrado");
    const perdido = cuenta("perdido");
    return {
      total: enZona.length,
      nuevo: cuenta("nuevo"),
      enCurso: cuenta("contactado") + cuenta("propuesta") + cuenta("negociacion") + cuenta("recuperacion"),
      propuesta: cuenta("propuesta") + cuenta("negociacion"),
      cerrado,
      tasaCierre: cerrado + perdido > 0 ? Math.round((cerrado / (cerrado + perdido)) * 100) : null,
      pendientes: acciones.filter((a) => a && a.estado !== "vencida").length,
      vencidas: acciones.filter((a) => a?.estado === "vencida").length,
    };
  }, [enZona]);

  const agenda = useMemo(() => {
    return visibles
      .filter((p) => etapaAbierta(p.etapa))
      .map((p) => ({ p, accion: proximaAccion(p) }))
      .filter((item): item is { p: Prospecto; accion: NonNullable<EstadoAccion> } => item.accion !== null)
      .sort((a, b) => a.accion.fecha.localeCompare(b.accion.fecha));
  }, [visibles]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name } = e.target;
    const rawValue = e.target.value;
    const keepCase = ["fecha", "etapa", "asesor", "canal", "zona"].includes(name);
    setForm((prev) => ({ ...prev, [name]: keepCase ? rawValue : rawValue.toUpperCase() }));
  };

  function exportarProspectos() {
    const rows = [
      ["FECHA", "PROSPECTO", "NEGOCIO", "CONTACTO", "CORREO", "PRODUCTO", "ETAPA", "ASESOR", "ZONA"],
      ...enZona.map((item) => [item.fecha, item.nombreProspecto, item.nombreNegocio, item.contacto1, item.correo, item.productoInteres ?? "", ETAPA_LABEL[item.etapa], item.asesor, item.zona]),
    ];
    const csv = rows.map((row) => row.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }));
    link.download = "prospectos-oxda.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  /* ---------- Piezas ---------- */
  // Funciones que devuelven JSX (no componentes): así React no recrea la tarjeta en cada
  // actualización, lo que cancelaría un arrastre en curso.
  const selectorEtapa = (p: Prospecto, clase: string) => (
    <select
      className={clase}
      aria-label={`Mover ${p.nombreNegocio} a otra etapa`}
      value={p.etapa}
      onClick={(evento) => evento.stopPropagation()}
      onChange={(evento) => void moverEtapa(p.id, evento.target.value as Etapa)}
    >
      {ETAPAS.map((etapa) => <option key={etapa} value={etapa}>{ETAPA_LABEL[etapa]}</option>)}
    </select>
  );

  const tarjeta = (p: Prospecto) => {
    const accion = etapaAbierta(p.etapa) ? proximaAccion(p) : null;
    return (
      <article
        key={p.id}
        className={`crm-tarjeta${arrastrando === p.id ? " arrastrando" : ""}`}
        data-id={p.id}
        draggable={arrastreNativo}
        tabIndex={0}
        aria-label={`${p.nombreNegocio}, ${ETAPA_LABEL[p.etapa]}. Enter para abrir.`}
        onDragStart={(evento) => {
          evento.dataTransfer.setData("text/plain", p.id);
          evento.dataTransfer.effectAllowed = "move";
          setArrastrando(p.id);
        }}
        onDragEnd={() => { setArrastrando(null); setSobreEtapa(null); }}
        onClick={() => { if (!evitarClic.current) abrirDetalle(p); }}
        onKeyDown={(evento) => { if (evento.key === "Enter") abrirDetalle(p); }}
        onContextMenu={(evento) => { if (toque.current) evento.preventDefault(); }}
      >
        <div className="crm-tarjeta-cabeza">
          <GripVertical size={14} className="crm-agarre" aria-hidden="true" />
          <strong>{p.nombreNegocio}</strong>
        </div>
        <p className="crm-tarjeta-persona">{p.nombreProspecto}{p.cargoProspecto ? ` · ${p.cargoProspecto}` : ""}</p>
        {p.productoInteres && <span className="crm-chip"><Package size={12} aria-hidden="true" /> {p.productoInteres}</span>}
        {accion && (
          <span className={`crm-accion ${accion.estado}`}>
            <CalendarClock size={12} aria-hidden="true" /> {ESTADO_ACCION_TEXTO[accion.estado]} · {fmtCorta(accion.fecha)}
            {accion.accion && <span className="crm-accion-texto"> · {accion.accion}</span>}
          </span>
        )}
        <div className="crm-tarjeta-pie">
          <span className="crm-avatar" title={p.asesor}>{iniciales(p.asesor)}</span>
          <span className="crm-meta">
            {p.municipio && <span><MapPin size={11} aria-hidden="true" /> {p.municipio}</span>}
            <span title="Seguimientos"><MessageSquarePlus size={11} aria-hidden="true" /> {p.seguimientos.length}</span>
          </span>
          {selectorEtapa(p, "crm-mover")}
        </div>
      </article>
    );
  };

  const botonVista = (valor: Vista, etiqueta: string, Icono: React.ElementType) => (
    <button key={valor} type="button" className={`crm-vista${vista === valor ? " activa" : ""}`} aria-pressed={vista === valor} onClick={() => setVista(valor)}>
      <Icono size={15} aria-hidden="true" /> {etiqueta}
    </button>
  );

  return (
    <>
      <div className="topbar">
        <span className="topbar-title">🤝 CRM</span>
        <span className="topbar-badge">Embudo · Prospectos · Seguimiento</span>
      </div>

      <div className="page crm-pagina">
        <div className="crm-encabezado">
          <div>
            <h1 className="page-title">Prospectos y CRM</h1>
            <p className="page-subtitle">Arrastra cada prospecto por las etapas del embudo y lleva su seguimiento en un solo lugar.</p>
          </div>
          <div className="crm-acciones">
            <button className="btn btn-ghost" onClick={exportarProspectos}><Download size={16} /> Exportar</button>
            <button className="btn btn-primary" onClick={abrirNuevo}><Plus size={16} /> Nuevo prospecto</button>
          </div>
        </div>

        {/* Indicadores */}
        <div className="crm-kpis">
          <div className="crm-kpi"><span>Total prospectos</span><strong>{totales.total}</strong><small>{totales.nuevo} nuevos</small></div>
          <div className="crm-kpi"><span>En curso</span><strong>{totales.enCurso}</strong><small>{totales.propuesta} en propuesta o negociación</small></div>
          <div className="crm-kpi exito"><span>Cerrados</span><strong>{totales.cerrado}</strong><small>{totales.tasaCierre === null ? "Sin cierres aún" : `${totales.tasaCierre}% de tasa de cierre`}</small></div>
          <div className={`crm-kpi${totales.vencidas > 0 ? " alerta" : ""}`}>
            <span>Seguimientos pendientes</span><strong>{totales.pendientes}</strong>
            <small>{totales.vencidas > 0 ? `${totales.vencidas} vencidos` : "Ninguno vencido"}</small>
          </div>
        </div>

        {/* Embudo proporcional */}
        {totales.total > 0 && (
          <div className="crm-barra" aria-label="Distribución del embudo">
            {ETAPAS.map((etapa) => {
              const cantidad = enZona.filter((p) => p.etapa === etapa).length;
              if (cantidad === 0) return null;
              return (
                <span key={etapa} style={{ flexGrow: cantidad, background: ETAPA_COLOR[etapa] }} title={`${ETAPA_LABEL[etapa]}: ${cantidad}`}>
                  {ETAPA_LABEL[etapa]} {cantidad}
                </span>
              );
            })}
          </div>
        )}

        {/* Vistas y filtros */}
        <div className="crm-herramientas">
          <div className="crm-vistas" role="group" aria-label="Vista">
            {botonVista("embudo", "Embudo", KanbanSquare)}
            {botonVista("lista", "Lista", List)}
            {botonVista("agenda", "Agenda", CalendarClock)}
          </div>
          <label className="crm-buscar">
            <Search size={15} aria-hidden="true" />
            <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar nombre, negocio, teléfono, producto…" aria-label="Buscar prospectos" />
          </label>
          {!asesorPropio && (
            <select className="form-input crm-filtro" value={filtroAsesor} onChange={(e) => setFiltroAsesor(e.target.value)} aria-label="Filtrar por asesor">
              <option value="todos">Todos los asesores</option>
              {ASESORES.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          )}
          {vista === "lista" && (
            <select className="form-input crm-filtro" value={filtroEtapa} onChange={(e) => setFiltroEtapa(e.target.value as Etapa | "todas")} aria-label="Filtrar por etapa">
              <option value="todas">Todas las etapas</option>
              {ETAPAS.map((e) => <option key={e} value={e}>{ETAPA_LABEL[e]}</option>)}
            </select>
          )}
        </div>

        {!cargado && <p className="page-subtitle">Cargando prospectos…</p>}

        {cargado && prospectos.length === 0 && (
          <div className="card empty">
            <div className="empty-icon">🤝</div>
            <p>Aún no hay prospectos capturados.</p>
            <button className="btn btn-primary" onClick={abrirNuevo}><Plus size={16} /> Capturar el primero</button>
          </div>
        )}

        {/* ================= EMBUDO ================= */}
        {hayTablero && (
          <>
          <p className="crm-pista-tactil"><GripVertical size={14} aria-hidden="true" /> Mantén presionada una tarjeta y arrástrala a otra etapa.</p>
          <div className="crm-tablero" ref={tableroRef}>
            {ETAPAS.map((etapa) => (
              <section
                key={etapa}
                data-etapa={etapa}
                className={`crm-columna${sobreEtapa === etapa ? " destino" : ""}`}
                style={{ "--etapa": ETAPA_COLOR[etapa] } as React.CSSProperties}
                aria-label={`${ETAPA_LABEL[etapa]}: ${porEtapa[etapa].length} prospectos`}
                onDragOver={(evento) => {
                  evento.preventDefault();
                  evento.dataTransfer.dropEffect = "move";
                  if (sobreEtapa !== etapa) setSobreEtapa(etapa);
                }}
                onDragLeave={(evento) => {
                  if (!evento.currentTarget.contains(evento.relatedTarget as Node | null)) setSobreEtapa(null);
                }}
                onDrop={(evento) => {
                  evento.preventDefault();
                  const id = evento.dataTransfer.getData("text/plain");
                  setSobreEtapa(null);
                  setArrastrando(null);
                  if (id) void moverEtapa(id, etapa);
                }}
              >
                <header className="crm-columna-cabeza">
                  <span className="crm-punto" aria-hidden="true" />
                  <div>
                    <h2>{ETAPA_LABEL[etapa]}</h2>
                    <small>{ETAPA_AYUDA[etapa]}</small>
                  </div>
                  <span className="crm-contador">{porEtapa[etapa].length}</span>
                </header>
                <div className="crm-columna-cuerpo">
                  {porEtapa[etapa].map(tarjeta)}
                  {porEtapa[etapa].length === 0 && <div className="crm-columna-vacia">Arrastra un prospecto aquí</div>}
                </div>
              </section>
            ))}
          </div>
          </>
        )}

        {/* ================= LISTA ================= */}
        {cargado && prospectos.length > 0 && vista === "lista" && (
          <div className="card">
            {prospectosFiltrados.length === 0 ? (
              <div className="empty">
                <div className="empty-icon">🔎</div>
                <p>Ningún prospecto coincide con tu búsqueda.</p>
              </div>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Prospecto / Negocio</th>
                      <th>Contacto</th>
                      <th>Ubicación</th>
                      <th>Asesor</th>
                      <th>Canal</th>
                      <th>Etapa</th>
                      <th style={{ textAlign: "center" }}>Seg.</th>
                      <th style={{ textAlign: "center" }}>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prospectosFiltrados.map((p) => (
                      <tr key={p.id}>
                        <td style={{ whiteSpace: "nowrap" }}>{fmtDate(p.fecha)}</td>
                        <td>
                          <strong>{p.nombreProspecto}</strong>
                          <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                            {p.nombreNegocio} {p.cargoProspecto ? `· ${p.cargoProspecto}` : ""}
                          </div>
                          {p.productoInteres && <div style={{ fontSize: "12px", color: "var(--text-muted)", marginTop: 3 }}>Interés: {p.productoInteres}</div>}
                        </td>
                        <td>
                          {p.contacto1 && <div style={{ fontSize: "13px" }}>{p.contacto1}</div>}
                          {p.contacto2 && <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>{p.contacto2}</div>}
                          {p.correo && <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>{p.correo}</div>}
                        </td>
                        <td>
                          {p.municipio}
                          {p.estado && <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>{p.estado}</div>}
                        </td>
                        <td>{p.asesor}</td>
                        <td>{p.canal}</td>
                        <td>
                          <span className="crm-etiqueta" style={{ "--etapa": ETAPA_COLOR[p.etapa] } as React.CSSProperties}>{ETAPA_LABEL[p.etapa]}</span>
                        </td>
                        <td style={{ textAlign: "center" }}><span className="badge badge-gray">{p.seguimientos.length}</span></td>
                        <td style={{ textAlign: "center" }}>
                          <div style={{ display: "flex", gap: "6px", justifyContent: "center" }}>
                            <button className="btn btn-ghost" style={{ padding: "5px 8px" }} onClick={() => abrirDetalle(p)} title="Seguimientos" aria-label={`Seguimientos de ${p.nombreNegocio}`}><ClipboardList size={14} /></button>
                            <button className="btn btn-ghost" style={{ padding: "5px 8px" }} onClick={() => abrirEditar(p)} title="Editar" aria-label={`Editar ${p.nombreNegocio}`}><Pencil size={14} /></button>
                            <button className="btn btn-danger" style={{ padding: "5px 8px" }} onClick={() => eliminarProspecto(p.id)} title="Eliminar" aria-label={`Eliminar ${p.nombreNegocio}`}><Trash2 size={14} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* ================= AGENDA ================= */}
        {cargado && prospectos.length > 0 && vista === "agenda" && (
          <div className="card">
            <h2 className="card-title"><CalendarClock size={17} /> Próximas acciones</h2>
            {agenda.length === 0 ? (
              <div className="empty">
                <div className="empty-icon">📅</div>
                <p>No hay acciones programadas. Al registrar un seguimiento con fecha próxima, aparece aquí.</p>
              </div>
            ) : (
              (["vencida", "hoy", "proxima"] as const).map((estado) => {
                const grupo = agenda.filter((item) => item.accion.estado === estado);
                if (grupo.length === 0) return null;
                return (
                  <section key={estado} className="crm-agenda-grupo">
                    <h3 className={`crm-agenda-titulo ${estado}`}>{estado === "vencida" ? "Vencidas" : estado === "hoy" ? "Para hoy" : "Próximas"} · {grupo.length}</h3>
                    {grupo.map(({ p, accion }) => (
                      <button key={p.id} type="button" className="crm-agenda-fila" onClick={() => abrirDetalle(p)}>
                        <span className={`crm-agenda-fecha ${estado}`}>{fmtCorta(accion.fecha)}</span>
                        <span className="crm-agenda-info">
                          <strong>{p.nombreNegocio}</strong>
                          <small>{accion.accion || "Sin acción descrita"} · {p.asesor}</small>
                        </span>
                        <span className="crm-etiqueta" style={{ "--etapa": ETAPA_COLOR[p.etapa] } as React.CSSProperties}>{ETAPA_LABEL[p.etapa]}</span>
                      </button>
                    ))}
                  </section>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* ================= PANEL DEL PROSPECTO ================= */}
      {detalle && (
        <div className="crm-capa" onClick={() => setDetalleId(null)}>
          <aside
            className="crm-panel"
            role="dialog"
            aria-modal="true"
            aria-label={`Prospecto ${detalle.nombreNegocio}`}
            style={{ "--etapa": ETAPA_COLOR[detalle.etapa] } as React.CSSProperties}
            onClick={(evento) => evento.stopPropagation()}
          >
            <header className="crm-panel-cabeza">
              <div>
                <span className="crm-etiqueta">{ETAPA_LABEL[detalle.etapa]}</span>
                <h2>{detalle.nombreNegocio}</h2>
                <p>{detalle.nombreProspecto}{detalle.cargoProspecto ? ` · ${detalle.cargoProspecto}` : ""}</p>
              </div>
              <button className="crm-cerrar" onClick={() => setDetalleId(null)} aria-label="Cerrar"><X size={18} /></button>
            </header>

            <div className="crm-panel-cuerpo">
              <div className="crm-panel-botones">
                <label className="crm-panel-etapa">
                  Etapa
                  {selectorEtapa(detalle, "form-input")}
                </label>
                <button className="btn btn-ghost" onClick={() => abrirEditar(detalle)}><Pencil size={15} /> Editar</button>
                <button className="btn btn-danger" onClick={() => eliminarProspecto(detalle.id)} aria-label="Eliminar prospecto"><Trash2 size={15} /></button>
              </div>

              <div className="crm-contacto">
                {soloDigitos(detalle.contacto1).length === 10 && (
                  <>
                    <a className="crm-contacto-boton" href={`tel:${soloDigitos(detalle.contacto1)}`}><Phone size={15} /> Llamar</a>
                    <a className="crm-contacto-boton whatsapp" href={`https://wa.me/52${soloDigitos(detalle.contacto1)}`} target="_blank" rel="noreferrer"><MessageCircle size={15} /> WhatsApp</a>
                  </>
                )}
                {detalle.correo && <a className="crm-contacto-boton" href={`mailto:${detalle.correo.toLowerCase()}`}><Mail size={15} /> Correo</a>}
              </div>

              <dl className="crm-datos">
                <div><dt>Contactos</dt><dd>{detalle.contacto1 || "—"}{detalle.contacto2 && <small>{detalle.contacto2}</small>}</dd></div>
                <div><dt>Correo</dt><dd>{detalle.correo || "—"}</dd></div>
                <div><dt>Ubicación</dt><dd>{[detalle.municipio, detalle.estado].filter(Boolean).join(", ") || "—"}</dd></div>
                <div><dt>Zona</dt><dd>{detalle.zona || "—"}</dd></div>
                <div><dt>Asesor</dt><dd>{detalle.asesor}</dd></div>
                <div><dt>Canal</dt><dd>{detalle.canal}</dd></div>
                <div><dt>Capturado</dt><dd>{fmtDate(detalle.fecha)}</dd></div>
                <div><dt>Producto de interés</dt><dd>{detalle.productoInteres || "—"}</dd></div>
                {detalle.notas && <div className="ancho"><dt>Notas</dt><dd>{detalle.notas}</dd></div>}
              </dl>

              <form className="crm-seg-form" onSubmit={agregarSeguimiento}>
                <h3><MessageSquarePlus size={16} /> Registrar seguimiento</h3>
                <div className="crm-seg-campos">
                  <div className="form-group">
                    <label className="form-label">Fecha</label>
                    <input className="form-input" type="date" value={formSeg.fecha} onChange={(e) => setFormSeg((s) => ({ ...s, fecha: e.target.value }))} required />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Tipo de contacto</label>
                    <select className="form-input" value={formSeg.tipo} onChange={(e) => setFormSeg((s) => ({ ...s, tipo: e.target.value as Seguimiento["tipo"] }))}>
                      {TIPOS_SEGUIMIENTO.map((t) => <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
                    </select>
                  </div>
                  <div className="form-group ancho">
                    <label className="form-label">Comentario / resultado</label>
                    <textarea className="form-input" rows={2} value={formSeg.comentario} onChange={(e) => setFormSeg((s) => ({ ...s, comentario: e.target.value }))} placeholder="¿Qué se conversó, qué interés mostró, objeciones, etc.?" style={{ resize: "vertical" }} required />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Próxima acción</label>
                    <input className="form-input" type="text" value={formSeg.proximaAccion} onChange={(e) => setFormSeg((s) => ({ ...s, proximaAccion: e.target.value }))} placeholder="Ej. Enviar cotización" />
                  </div>
                  <div className="form-group">
                    <label className="form-label">Fecha próxima acción</label>
                    <input className="form-input" type="date" value={formSeg.fechaProxima} onChange={(e) => setFormSeg((s) => ({ ...s, fechaProxima: e.target.value }))} />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary"><Save size={16} /> Guardar seguimiento</button>
              </form>

              <section>
                <h3 className="crm-subtitulo"><ClipboardList size={16} /> Historial · {detalle.seguimientos.length}</h3>
                {detalle.seguimientos.length === 0 ? (
                  <p className="page-subtitle">Aún no hay seguimientos para este prospecto.</p>
                ) : (
                  <ol className="crm-historial">
                    {[...detalle.seguimientos].sort((a, b) => b.fecha.localeCompare(a.fecha)).map((s) => (
                      <li key={s.id}>
                        <div className="crm-historial-cabeza">
                          <span className="crm-historial-tipo">{s.tipo}</span>
                          <span>{fmtDate(s.fecha)}</span>
                          {s.fechaProxima && <span className="crm-historial-prox">Próx: {fmtDate(s.fechaProxima)}</span>}
                          <button className="crm-historial-borrar" onClick={() => eliminarSeguimiento(s.id)} aria-label="Eliminar seguimiento" title="Eliminar seguimiento"><Trash2 size={13} /></button>
                        </div>
                        <p>{s.comentario}</p>
                        {s.proximaAccion && <small><strong>Próxima acción:</strong> {s.proximaAccion}</small>}
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </aside>
        </div>
      )}

      {/* ================= CAPTURA / EDICIÓN ================= */}
      {formAbierto && (
        <div className="crm-capa centrada" onClick={cerrarFormulario}>
          <div className="crm-modal" role="dialog" aria-modal="true" aria-label={editando ? "Editar prospecto" : "Nuevo prospecto"} onClick={(evento) => evento.stopPropagation()}>
            <header className="crm-modal-cabeza">
              <h2><Contact size={18} /> {editando ? "Editar prospecto" : "Nueva captura de prospecto"}</h2>
              <button className="crm-cerrar" onClick={cerrarFormulario} aria-label="Cerrar"><X size={18} /></button>
            </header>
            <form onSubmit={guardarProspecto} className="crm-modal-cuerpo">
              <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
                <div className="form-group">
                  <label className="form-label"><CalendarDays size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />Fecha de captura</label>
                  <input className="form-input" type="date" name="fecha" value={form.fecha} onChange={handleChange} required />
                </div>
                <div className="form-group">
                  <label className="form-label"><UserCircle size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />Asesor</label>
                  <select className="form-input" name="asesor" value={form.asesor} onChange={handleChange} disabled={Boolean(asesorPropio)}>
                    {(asesorPropio ? [asesorPropio] : ASESORES).map((a) => <option key={a}>{a}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Canal o medio</label>
                  <select className="form-input" name="canal" value={form.canal} onChange={handleChange}>
                    {CANALES.map((c) => <option key={c}>{c}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Zona comercial</label>
                  <select className="form-input" name="zona" value={form.zona} onChange={handleChange}>
                    {OXDA_ZONES.filter((item) => item !== "TODAS").map((item) => <option key={item}>{item}</option>)}
                  </select>
                </div>
                <div className="form-group crm-doble">
                  <label className="form-label">Nombre del prospecto</label>
                  <input className="form-input" type="text" name="nombreProspecto" value={form.nombreProspecto} onChange={handleChange} placeholder="Ej. Juan Pérez" required />
                </div>
                <div className="form-group">
                  <label className="form-label">Cargo del prospecto</label>
                  <input className="form-input" type="text" name="cargoProspecto" value={form.cargoProspecto} onChange={handleChange} placeholder="Ej. Gerente de compras" />
                </div>
                <div className="form-group crm-doble">
                  <label className="form-label"><Store size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />Nombre del negocio</label>
                  <input className="form-input" type="text" name="nombreNegocio" value={form.nombreNegocio} onChange={handleChange} placeholder="Ej. Cremería Los Altos" required />
                </div>
                <div className="form-group">
                  <label className="form-label"><MapPin size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />Municipio</label>
                  <input className="form-input" type="text" name="municipio" value={form.municipio} onChange={handleChange} placeholder="Ej. Guadalajara" />
                </div>
                <div className="form-group">
                  <label className="form-label">Estado</label>
                  <input className="form-input" type="text" name="estado" value={form.estado} onChange={handleChange} placeholder="Ej. Jalisco" />
                </div>
                <div className="form-group">
                  <label className="form-label"><Phone size={12} style={{ verticalAlign: "-2px", marginRight: 4 }} />Contacto 1</label>
                  <input className="form-input" type="tel" name="contacto1" value={form.contacto1} onChange={handleChange} placeholder="10 dígitos · obligatorio" minLength={10} maxLength={14} required />
                </div>
                <div className="form-group">
                  <label className="form-label">Contacto 2</label>
                  <input className="form-input" type="tel" name="contacto2" value={form.contacto2} onChange={handleChange} placeholder="Teléfono alternativo" />
                </div>
                <div className="form-group crm-doble">
                  <label className="form-label">Correo electrónico</label>
                  <input className="form-input" type="email" name="correo" value={form.correo} onChange={handleChange} placeholder="correo@negocio.com" />
                </div>
                <div className="form-group crm-doble">
                  <label className="form-label">Producto de interés · catálogo vigente</label>
                  <BuscadorOpciones
                    ariaLabel="Producto de interés"
                    permitirVacio
                    disabled={catalogLoading || catalogProducts.length === 0}
                    placeholder={catalogLoading
                      ? "Cargando catálogo…"
                      : !form.productoInteresId && form.productoInteres
                        ? `Anterior: ${form.productoInteres}`
                        : "Buscar producto por nombre o código…"}
                    valor={form.productoInteresId ?? ""}
                    alCambiar={(productoInteresId) => setForm((actual) => ({ ...actual, productoInteresId }))}
                    opciones={catalogProducts.map((producto) => ({ valor: String(producto.id), etiqueta: `${producto.code} · ${producto.product}` }))}
                  />
                  {!catalogLoading && catalogProducts.length === 0 && (
                    <small style={{ color: "var(--danger)" }}>No hay productos activos en el catálogo de precios.</small>
                  )}
                </div>
                <div className="form-group">
                  <label className="form-label">Etapa actual</label>
                  <select className="form-input" name="etapa" value={form.etapa} onChange={handleChange}>
                    {ETAPAS.map((e) => <option key={e} value={e}>{ETAPA_LABEL[e]}</option>)}
                  </select>
                </div>
                <div className="form-group" style={{ gridColumn: "1 / -1" }}>
                  <label className="form-label">Notas adicionales</label>
                  <textarea className="form-input" name="notas" rows={3} value={form.notas} onChange={handleChange} placeholder="Observaciones, referencias, ubicación, etc." style={{ resize: "vertical" }} />
                </div>
              </div>
              <div className="crm-modal-pie">
                <button type="button" className="btn btn-ghost" onClick={resetForm}><X size={16} /> Limpiar</button>
                <button type="submit" className="btn btn-primary"><Save size={16} /> {editando ? "Guardar cambios" : "Guardar prospecto"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ================= AVISOS ================= */}
      {aviso && (
        <div className={`crm-aviso ${aviso.tipo}`} role="status">
          <span>{aviso.text}</span>
          {aviso.deshacer && (
            <button type="button" onClick={() => { const accion = aviso.deshacer; setAviso(null); accion?.(); }}>Deshacer</button>
          )}
        </div>
      )}
    </>
  );
}
