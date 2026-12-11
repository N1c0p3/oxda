"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, DatabaseZap, Eye, RefreshCw, RotateCcw, Search } from "lucide-react";

type Agente = {
  equipo: string | null;
  version: string | null;
  administrador: boolean | null;
  sin_acceso: string[];
  ultimo_contacto: string | null;
  ultima_sync: string | null;
  ultimo_error: string | null;
  duracion_segundos: number | null;
};

type Tabla = {
  base: string;
  tabla: string;
  producto: string;
  filas: number;
  tamano_mb: number | null;
  sincronizar: boolean;
  filas_sincronizadas: number | null;
  sincronizada_at: string | null;
  error: string | null;
};

type Muestra = { base: string; tabla: string; filas: Array<{ llave: string; datos: Record<string, unknown> }> };

const PRODUCTOS: Record<string, string> = {
  comercial: "Comercial",
  contabilidad: "Contabilidad",
  nominas: "Nóminas",
  general: "General",
  otro: "Otra base",
};

const numero = (valor: number | null | undefined) => (valor ?? 0).toLocaleString("es-MX");

function hace(fecha: string | null) {
  if (!fecha) return "nunca";
  const minutos = Math.round((Date.now() - new Date(fecha).getTime()) / 60_000);
  if (minutos < 1) return "hace un momento";
  if (minutos < 60) return `hace ${minutos} min`;
  if (minutos < 48 * 60) return `hace ${Math.round(minutos / 60)} h`;
  return `hace ${Math.round(minutos / 1440)} días`;
}

function salud(agente: Agente | null) {
  if (!agente?.ultimo_contacto) return { texto: "Sin conectar", badge: "badge-gray" };
  const minutos = (Date.now() - new Date(agente.ultimo_contacto).getTime()) / 60_000;
  if (agente.ultimo_error) return { texto: "Con errores", badge: "badge-red" };
  if (minutos <= 35) return { texto: "Conectado", badge: "badge-green" };
  if (minutos <= 24 * 60) return { texto: "Equipo apagado o sin internet", badge: "badge-orange" };
  return { texto: "Sin contacto", badge: "badge-red" };
}

export default function ContpaqiPage() {
  const [agente, setAgente] = useState<Agente | null>(null);
  const [tablas, setTablas] = useState<Tabla[]>([]);
  const [espacio, setEspacio] = useState<{ usadoMb: number; limiteMb: number } | null>(null);
  const [cargado, setCargado] = useState(false);
  const [buscar, setBuscar] = useState("");
  const [soloActivas, setSoloActivas] = useState(false);
  const [muestra, setMuestra] = useState<Muestra | null>(null);
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const cargar = useCallback(async () => {
    const response = await fetch("/api/v1/contpaqi", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error ?? "No fue posible cargar CONTPAQi");
    setAgente(data.agente);
    setTablas(data.tablas);
    setEspacio(data.espacio ?? null);
    setCargado(true);
  }, []);

  useEffect(() => {
    cargar().catch((fallo: Error) => setError(fallo.message));
  }, [cargar]);

  async function cambiar(cuerpo: { base: string; tabla?: string; sincronizar?: boolean; reenviar?: boolean }) {
    setOcupado(true);
    setError("");
    try {
      const response = await fetch("/api/v1/contpaqi", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cuerpo),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "No fue posible guardar");
      await cargar();
    } catch (fallo) {
      setError(fallo instanceof Error ? fallo.message : "No fue posible guardar");
    } finally {
      setOcupado(false);
    }
  }

  function activar(tabla: Tabla | null, base: string, producto: string, sincronizar: boolean) {
    if (sincronizar && producto === "nominas"
      && !confirm("Nóminas trae sueldos, RFC, CURP y cuentas bancarias del personal. ¿Seguro que quieres copiarla a OXDA?")) return;
    if (!sincronizar && !confirm(`Se borrará de OXDA la copia de ${tabla ? tabla.tabla : `todas las tablas de ${base}`}. En CONTPAQi no cambia nada. ¿Continuar?`)) return;
    void cambiar({ base, ...(tabla ? { tabla: tabla.tabla } : {}), sincronizar });
  }

  async function verMuestra(tabla: Tabla) {
    setError("");
    const response = await fetch(`/api/v1/contpaqi?base=${encodeURIComponent(tabla.base)}&tabla=${encodeURIComponent(tabla.tabla)}`, { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) {
      setError(data.error ?? "No fue posible cargar la muestra");
      return;
    }
    setMuestra({ base: tabla.base, tabla: tabla.tabla, filas: data.filas });
  }

  const bases = useMemo(() => {
    const termino = buscar.trim().toLowerCase();
    const grupos = new Map<string, Tabla[]>();
    for (const tabla of tablas) {
      if (soloActivas && !tabla.sincronizar) continue;
      if (termino && !`${tabla.base} ${tabla.tabla}`.toLowerCase().includes(termino)) continue;
      grupos.set(tabla.base, [...(grupos.get(tabla.base) ?? []), tabla]);
    }
    return [...grupos.entries()];
  }, [tablas, buscar, soloActivas]);

  const activas = tablas.filter((tabla) => tabla.sincronizar);
  const copiadas = activas.reduce((suma, tabla) => suma + (tabla.filas_sincronizadas ?? 0), 0);
  const estado = salud(agente);

  return (
    <div className="page" style={{ padding: "4px 4px 30px" }}>
      <header className="page-header" style={{ display: "flex", justifyContent: "space-between", gap: 14, flexWrap: "wrap" }}>
        <div>
          <h1 className="page-title">CONTPAQi</h1>
          <p className="page-subtitle">Copia de solo lectura desde el equipo de CONTPAQi, cada 15 minutos</p>
        </div>
        <button className="btn btn-ghost" disabled={ocupado} onClick={() => void cargar().catch((fallo: Error) => setError(fallo.message))}>
          <RefreshCw size={15} /> Actualizar
        </button>
      </header>

      {error && <div className="alert alert-error" style={{ marginBottom: 14 }}>{error}</div>}

      <div className="card">
        <h2 className="card-title"><DatabaseZap size={17} /> Programa puente <span className={`badge ${estado.badge}`}>{estado.texto}</span></h2>
        {cargado && !agente ? (
          <p className="page-subtitle">
            Todavía no se conecta. Copia OxdaContpaqi.exe al equipo de CONTPAQi, ábrelo con doble clic y sigue los pasos.
            Te pedirá el token CONTPAQI_SYNC_TOKEN.
          </p>
        ) : agente && (
          <div className="table-wrap"><table>
            <tbody>
              <tr><td><strong>Equipo</strong></td><td>{agente.equipo ?? "—"} · versión {agente.version ?? "—"}</td></tr>
              <tr><td><strong>Último contacto</strong></td><td>{hace(agente.ultimo_contacto)}</td></tr>
              <tr><td><strong>Última sincronización</strong></td><td>{hace(agente.ultima_sync)}{agente.duracion_segundos !== null && ` · tardó ${agente.duracion_segundos} s`}</td></tr>
              {agente.ultimo_error && <tr><td><strong>Error</strong></td><td>{agente.ultimo_error}</td></tr>}
            </tbody>
          </table></div>
        )}
        {agente?.administrador && (
          <div className="alert alert-error" style={{ marginTop: 12 }}>
            <AlertTriangle size={15} /> El programa se conecta con un usuario administrador. Vuelve a ejecutar el instalador para que use el de solo lectura.
          </div>
        )}
        {(agente?.sin_acceso.length ?? 0) > 0 && (
          <div className="alert alert-error" style={{ marginTop: 12 }}>
            <AlertTriangle size={15} /> Sin permiso de lectura en: {agente?.sin_acceso.join(", ")}. Si son empresas nuevas, vuelve a ejecutar el instalador en ese equipo.
          </div>
        )}
      </div>

      {tablas.length > 0 && (
        <div className="kpi-grid">
          <div className="kpi-card blue"><div className="kpi-label">Bases encontradas</div><div className="kpi-value">{new Set(tablas.map((tabla) => tabla.base)).size}</div></div>
          <div className="kpi-card green"><div className="kpi-label">Tablas copiándose</div><div className="kpi-value">{numero(activas.length)}</div><div className="kpi-unit">de {numero(tablas.length)}</div></div>
          <div className="kpi-card orange"><div className="kpi-label">Filas en OXDA</div><div className="kpi-value">{numero(copiadas)}</div></div>
          {espacio && (
            <div className={`kpi-card ${espacio.usadoMb >= espacio.limiteMb * 0.9 ? "red" : "blue"}`}>
              <div className="kpi-label">Espacio usado</div>
              <div className="kpi-value">{numero(espacio.usadoMb)} MB</div>
              <div className="kpi-unit">de {numero(espacio.limiteMb)} MB permitidos</div>
            </div>
          )}
        </div>
      )}

      {muestra && (
        <div className="card">
          <h2 className="card-title" style={{ justifyContent: "space-between" }}>
            <span><Eye size={17} /> {muestra.base} · {muestra.tabla}</span>
            <button className="btn btn-ghost" onClick={() => setMuestra(null)}>Cerrar</button>
          </h2>
          {muestra.filas.length === 0 ? <p className="page-subtitle">Todavía no hay filas copiadas de esta tabla.</p> : (
            <pre style={{ maxHeight: 420, overflow: "auto", fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {JSON.stringify(muestra.filas.map((fila) => fila.datos), null, 2)}
            </pre>
          )}
        </div>
      )}

      {tablas.length > 0 && (
        <div className="card">
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center", marginBottom: 12 }}>
            <label style={{ position: "relative", flex: "1 1 240px" }}>
              <Search size={15} style={{ position: "absolute", left: 10, top: 11 }} aria-hidden="true" />
              <input className="form-input" style={{ paddingLeft: 32 }} placeholder="Buscar base o tabla" aria-label="Buscar base o tabla" value={buscar} onChange={(evento) => setBuscar(evento.target.value)} />
            </label>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" checked={soloActivas} onChange={(evento) => setSoloActivas(evento.target.checked)} /> Solo las que se copian
            </label>
          </div>

          {bases.map(([base, lista]) => {
            const producto = lista[0].producto;
            return (
              <section key={base} style={{ marginBottom: 22 }}>
                <h2 className="card-title" style={{ flexWrap: "wrap" }}>
                  {base} <span className="badge badge-blue">{PRODUCTOS[producto] ?? producto}</span>
                  <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
                    <button className="btn btn-ghost" disabled={ocupado} onClick={() => activar(null, base, producto, true)}>Copiar todas</button>
                    <button className="btn btn-ghost" disabled={ocupado} onClick={() => activar(null, base, producto, false)}>Apagar todas</button>
                  </span>
                </h2>
                {producto === "nominas" && (
                  <p className="page-subtitle" style={{ marginBottom: 8 }}>Nóminas viene apagada porque trae sueldos y datos personales del personal.</p>
                )}
                <div className="table-wrap"><table>
                  <thead><tr><th>Copiar</th><th>Tabla</th><th>Filas en CONTPAQi</th><th>Copiadas</th><th>Última copia</th><th></th></tr></thead>
                  <tbody>
                    {lista.map((tabla) => (
                      <tr key={tabla.tabla}>
                        <td>
                          <input type="checkbox" aria-label={`Copiar ${tabla.tabla}`} checked={tabla.sincronizar} disabled={ocupado} onChange={(evento) => activar(tabla, base, producto, evento.target.checked)} />
                        </td>
                        <td>
                          <strong>{tabla.tabla}</strong>
                          {tabla.error && <div className="page-subtitle" style={{ color: "var(--danger)" }}>{tabla.error}</div>}
                          {!tabla.sincronizar && tabla.filas > 250_000 && <div className="page-subtitle">Apagada por tamaño; actívala si la necesitas.</div>}
                        </td>
                        <td>{numero(tabla.filas)}{tabla.tamano_mb !== null && <span className="page-subtitle"> · {tabla.tamano_mb} MB</span>}</td>
                        <td>{tabla.sincronizar ? numero(tabla.filas_sincronizadas) : "—"}</td>
                        <td>{tabla.sincronizar ? hace(tabla.sincronizada_at) : "—"}</td>
                        <td>
                          <div style={{ display: "flex", gap: 6 }}>
                            <button className="btn btn-ghost" disabled={!tabla.sincronizar} onClick={() => void verMuestra(tabla)} aria-label={`Ver muestra de ${tabla.tabla}`}><Eye size={14} /></button>
                            <button className="btn btn-ghost" disabled={!tabla.sincronizar || ocupado} onClick={() => void cambiar({ base, tabla: tabla.tabla, reenviar: true })} aria-label={`Reenviar ${tabla.tabla}`} title="Volver a copiar completa"><RotateCcw size={14} /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
