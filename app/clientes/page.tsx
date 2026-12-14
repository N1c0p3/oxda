"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CircleDollarSign, Search, UserCheck, UserX, UsersRound, X } from "lucide-react";
import { useZone } from "@/components/zone-filter";

type Cliente = {
  id: number;
  codigo: string;
  nombre: string;
  zona: string;
  vendedor: string;
  venta: number;
  ultimaCompra: string;
  saldo: number;
};

type Vendedor = { clave: string; nombre: string; equipo: boolean };
type Aviso = { tipo: "ok" | "error"; texto: string; deshacer?: () => void };
type Cambio = { id: number; vendedor: string };

const SIN_VENDEDOR = "";
const TODOS = "todos";

const money = (value: number) =>
  value.toLocaleString("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });

function normalizar(texto: string) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function iniciales(nombre: string) {
  return nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((parte) => parte[0]).join("").toUpperCase() || "?";
}

export default function ClientesPorVendedorPage() {
  const { zone } = useZone();
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [vendedores, setVendedores] = useState<Vendedor[]>([]);
  const [cargado, setCargado] = useState(false);
  const [error, setError] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [filtro, setFiltro] = useState<string>(TODOS);
  const [orden, setOrden] = useState<"venta" | "nombre">("venta");
  const [seleccion, setSeleccion] = useState<Set<number>>(new Set());
  const [destino, setDestino] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  // "Deshacer" corre después; necesita la lista vigente, no la del momento del aviso.
  const clientesRef = useRef(clientes);
  useEffect(() => {
    clientesRef.current = clientes;
  }, [clientes]);

  useEffect(() => {
    fetch("/api/v1/clientes/asignacion")
      .then(async (res) => {
        const datos = await res.json();
        if (!res.ok) throw new Error(datos.error || "No se pudieron cargar los clientes.");
        setClientes(datos.clientes);
        setVendedores(datos.vendedores);
        setDestino(datos.vendedores.find((v: Vendedor) => v.equipo)?.clave ?? "");
      })
      .catch((fallo: Error) => setError(fallo.message))
      .finally(() => setCargado(true));
  }, []);

  useEffect(() => {
    if (!aviso) return;
    const temporizador = setTimeout(() => setAviso(null), aviso.deshacer ? 8000 : 4000);
    return () => clearTimeout(temporizador);
  }, [aviso]);

  const nombreDe = (clave: string) => (clave ? vendedores.find((v) => v.clave === clave)?.nombre ?? clave : "Sin vendedor");

  const enZona = useMemo(() => clientes.filter((c) => zone === "TODAS" || c.zona === zone), [clientes, zone]);

  // Resumen por vendedor dentro de la zona elegida; el equipo de Gama va primero aunque no tenga clientes.
  const resumen = useMemo(() => {
    const cuentas = new Map<string, { clientes: number; venta: number }>();
    for (const c of enZona) {
      const actual = cuentas.get(c.vendedor) ?? { clientes: 0, venta: 0 };
      actual.clientes += 1;
      actual.venta += c.venta;
      cuentas.set(c.vendedor, actual);
    }
    const filas = vendedores
      .map((v) => ({ ...v, ...(cuentas.get(v.clave) ?? { clientes: 0, venta: 0 }) }))
      .filter((v) => v.equipo || v.clientes > 0);
    const sinVendedor = cuentas.get(SIN_VENDEDOR);
    return sinVendedor ? [...filas, { clave: SIN_VENDEDOR, nombre: "Sin vendedor", equipo: false, ...sinVendedor }] : filas;
  }, [enZona, vendedores]);

  const visibles = useMemo(() => {
    const palabras = normalizar(busqueda).split(/\s+/).filter(Boolean);
    return enZona
      .filter((c) => filtro === TODOS || c.vendedor === filtro)
      .filter((c) => palabras.every((palabra) => normalizar(`${c.codigo} ${c.nombre}`).includes(palabra)))
      .sort((a, b) => (orden === "venta" ? b.venta - a.venta : 0) || a.nombre.localeCompare(b.nombre, "es"));
  }, [enZona, filtro, busqueda, orden]);

  const todosMarcados = visibles.length > 0 && visibles.every((c) => seleccion.has(c.id));

  function alternar(id: number) {
    setSeleccion((previa) => {
      const nueva = new Set(previa);
      if (nueva.has(id)) nueva.delete(id);
      else nueva.add(id);
      return nueva;
    });
  }

  function alternarVisibles() {
    setSeleccion((previa) => {
      const nueva = new Set(previa);
      for (const c of visibles) {
        if (todosMarcados) nueva.delete(c.id);
        else nueva.add(c.id);
      }
      return nueva;
    });
  }

  async function asignar(cambios: Cambio[], mensaje: string, conDeshacer = true) {
    const previos = cambios.map(({ id }) => ({ id, vendedor: clientesRef.current.find((c) => c.id === id)?.vendedor ?? "" }));
    const aplicar = (lista: Cambio[]) => {
      const porId = new Map(lista.map((cambio) => [cambio.id, cambio.vendedor]));
      setClientes((actuales) => actuales.map((c) => (porId.has(c.id) ? { ...c, vendedor: porId.get(c.id) ?? "" } : c)));
    };
    aplicar(cambios);
    setGuardando(true);
    try {
      const res = await fetch("/api/v1/clientes/asignacion", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ asignaciones: cambios }),
      });
      const datos = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(datos.error || "No se pudo guardar.");
      setAviso({
        tipo: "ok",
        texto: mensaje,
        deshacer: conDeshacer ? () => void asignar(previos, "Se regresaron los clientes a como estaban.", false) : undefined,
      });
    } catch (fallo) {
      aplicar(previos);
      setAviso({ tipo: "error", texto: fallo instanceof Error ? fallo.message : "No se pudo guardar." });
    } finally {
      setGuardando(false);
    }
  }

  function asignarSeleccion() {
    const ids = [...seleccion].filter((id) => clientes.find((c) => c.id === id)?.vendedor !== destino);
    setSeleccion(new Set());
    if (ids.length === 0) {
      setAviso({ tipo: "ok", texto: `Esos clientes ya eran de ${nombreDe(destino)}.` });
      return;
    }
    void asignar(ids.map((id) => ({ id, vendedor: destino })), `${ids.length} ${ids.length === 1 ? "cliente pasó" : "clientes pasaron"} a ${nombreDe(destino)}.`);
  }

  return (
    <div className="page asig-pagina" style={{ padding: "4px 4px 32px" }}>
      <header className="page-header">
        <div>
          <h1 className="page-title">Clientes por vendedor</h1>
          <p className="page-subtitle">
            Reparte la cartera entre el equipo. Cada vendedor ve y atiende solo sus clientes: pedidos, cartera y ventas.
          </p>
        </div>
      </header>

      {error && <div className="alert alert-error">{error}</div>}
      {!cargado && <div className="card empty">Cargando clientes…</div>}

      {cargado && !error && (
        <>
          <section className="asig-resumen" aria-label="Clientes por vendedor">
            <button type="button" className={`asig-chip${filtro === TODOS ? " activo" : ""}`} onClick={() => setFiltro(TODOS)}>
              <span className="asig-chip-avatar todos"><UsersRound size={15} aria-hidden="true" /></span>
              <span className="asig-chip-texto">
                <strong>Todos</strong>
                <small>{enZona.length} clientes</small>
              </span>
            </button>
            {resumen.map((v) => (
              <button
                key={v.clave || "sin"}
                type="button"
                className={`asig-chip${filtro === v.clave ? " activo" : ""}${v.equipo ? " equipo" : ""}${v.clave === SIN_VENDEDOR ? " sin" : ""}`}
                onClick={() => setFiltro(v.clave)}
                aria-pressed={filtro === v.clave}
              >
                <span className="asig-chip-avatar">{v.clave === SIN_VENDEDOR ? <UserX size={15} aria-hidden="true" /> : iniciales(v.nombre)}</span>
                <span className="asig-chip-texto">
                  <strong>{v.nombre}</strong>
                  <small>{v.clientes} {v.clientes === 1 ? "cliente" : "clientes"}{v.venta > 0 ? ` · ${money(v.venta)}` : ""}</small>
                </span>
              </button>
            ))}
          </section>

          <div className="asig-barra">
            <label className="asig-buscar">
              <Search size={15} aria-hidden="true" />
              <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar por nombre o código…" aria-label="Buscar clientes" />
            </label>
            <select className="form-input asig-orden" value={orden} onChange={(e) => setOrden(e.target.value as "venta" | "nombre")} aria-label="Ordenar">
              <option value="venta">Mayor venta primero</option>
              <option value="nombre">Por nombre</option>
            </select>
          </div>

          <div className="card asig-lista">
            <div className="asig-cabeza">
              <label className="asig-marca">
                <input type="checkbox" checked={todosMarcados} onChange={alternarVisibles} aria-label="Seleccionar todos los clientes visibles" />
              </label>
              <span>Cliente</span>
              <span>Venta 2026</span>
              <span>Cartera</span>
              <span>Vendedor</span>
            </div>
            {visibles.length === 0 && (
              <div className="empty">
                <div className="empty-icon">🔎</div>
                <p>{filtro !== TODOS && !busqueda ? `${nombreDe(filtro)} aún no tiene clientes${zone === "TODAS" ? "" : ` en ${zone}`}. Selecciónalos desde “Todos” y asígnaselos.` : "Ningún cliente coincide con la búsqueda."}</p>
              </div>
            )}
            {visibles.map((c) => (
              <div key={c.id} className={`asig-fila${seleccion.has(c.id) ? " marcada" : ""}`}>
                <label className="asig-marca">
                  <input type="checkbox" checked={seleccion.has(c.id)} onChange={() => alternar(c.id)} aria-label={`Seleccionar ${c.nombre}`} />
                </label>
                <div className="asig-cliente">
                  <strong>{c.nombre}</strong>
                  <small>{c.codigo}{c.zona ? ` · ${c.zona}` : ""}</small>
                </div>
                <div className="asig-dato asig-venta">
                  <span className="asig-dato-etiqueta">Venta 2026</span>
                  <strong>{c.venta > 0 ? money(c.venta) : "—"}</strong>
                  {c.ultimaCompra && <small>Última: {new Date(`${c.ultimaCompra}T12:00:00`).toLocaleDateString("es-MX", { day: "numeric", month: "short" })}</small>}
                </div>
                <div className="asig-dato asig-cartera">
                  <span className="asig-dato-etiqueta">Cartera</span>
                  <strong className={c.saldo > 0 ? "con-saldo" : ""}>{c.saldo > 0 ? money(c.saldo) : "—"}</strong>
                </div>
                <select
                  className={`form-input asig-select${c.vendedor ? "" : " vacio"}`}
                  value={c.vendedor}
                  disabled={guardando}
                  aria-label={`Vendedor de ${c.nombre}`}
                  onChange={(e) => void asignar([{ id: c.id, vendedor: e.target.value }], `${c.nombre} pasó a ${nombreDe(e.target.value)}.`)}
                >
                  <option value={SIN_VENDEDOR}>Sin vendedor</option>
                  {vendedores.map((v) => <option key={v.clave} value={v.clave}>{v.nombre}</option>)}
                </select>
              </div>
            ))}
          </div>
        </>
      )}

      {seleccion.size > 0 && (
        <div className="asig-accion" role="region" aria-label="Asignar clientes seleccionados">
          <span className="asig-accion-cuenta"><UserCheck size={16} aria-hidden="true" /> {seleccion.size} {seleccion.size === 1 ? "cliente" : "clientes"}</span>
          <select className="form-input" value={destino} onChange={(e) => setDestino(e.target.value)} aria-label="Asignar a">
            {vendedores.map((v) => <option key={v.clave} value={v.clave}>{v.nombre}</option>)}
            <option value={SIN_VENDEDOR}>Sin vendedor</option>
          </select>
          <button type="button" className="btn btn-primary" onClick={asignarSeleccion} disabled={guardando}>Asignar</button>
          <button type="button" className="asig-accion-cerrar" onClick={() => setSeleccion(new Set())} aria-label="Quitar selección"><X size={16} aria-hidden="true" /></button>
        </div>
      )}

      {aviso && (
        <div className={`crm-aviso ${aviso.tipo}`} role="status">
          <span>{aviso.texto}</span>
          {aviso.deshacer && (
            <button type="button" onClick={() => { const accion = aviso.deshacer; setAviso(null); accion?.(); }}>Deshacer</button>
          )}
        </div>
      )}

      <p className="asig-nota"><CircleDollarSign size={13} aria-hidden="true" /> Al cambiar de vendedor a un cliente también se mueven sus documentos de cartera. Las ventas pasadas se quedan con quien las hizo.</p>
    </div>
  );
}
