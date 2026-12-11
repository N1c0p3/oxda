"use client";

import { useState } from "react";
import { Boxes, Handshake, LogIn, ShieldCheck } from "lucide-react";
import MaggieLogo from "@/components/maggie-logo";

function destinoSeguro() {
  const destino = new URLSearchParams(window.location.search).get("next");
  return destino?.startsWith("/") && !destino.startsWith("//") && !destino.includes("\\") ? destino : "/dashboard";
}

export default function LoginPage() {
  const [usuario, setUsuario] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [ocupado, setOcupado] = useState(false);

  async function entrar(evento: React.FormEvent) {
    evento.preventDefault();
    setOcupado(true);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuario, password }),
      });
      const data = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "No fue posible entrar");
      window.location.assign(destinoSeguro());
    } catch (fallo) {
      setError(fallo instanceof Error ? fallo.message : "No fue posible entrar");
      setOcupado(false);
    }
  }

  return (
    <main className="acceso">
      <section className="acceso-marca" aria-label="OXDA">
        <div className="acceso-logo"><span>OX</span> OXDA</div>
        <div>
          <p className="acceso-eyebrow">Sistema de Gestión</p>
          <h2>Toda la operación en un solo lugar.</h2>
          <ul className="acceso-puntos">
            <li><Boxes size={18} aria-hidden="true" /> Inventarios, logística y producción</li>
            <li><Handshake size={18} aria-hidden="true" /> Ventas, cartera y prospectos</li>
            <li><MaggieLogo size={18} aria-hidden="true" /> Maggie, tu asistente en Telegram</li>
          </ul>
        </div>
        <p className="acceso-pie"><ShieldCheck size={15} aria-hidden="true" /> Acceso personal: cada quien ve lo de su área.</p>
      </section>

      <form className="acceso-formulario" onSubmit={entrar}>
        <p className="acceso-eyebrow">Bienvenido</p>
        <h1>Inicia sesión</h1>
        <p className="acceso-ayuda">Entra con el usuario y la contraseña que te dio Dirección.</p>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
        <div className="form-group">
          <label className="form-label" htmlFor="login-usuario">Usuario</label>
          <input id="login-usuario" className="form-input" autoComplete="username" autoCapitalize="none" autoFocus required value={usuario} onChange={(evento) => setUsuario(evento.target.value)} placeholder="Por ejemplo: gama" />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="login-password">Contraseña</label>
          <input id="login-password" className="form-input" type="password" autoComplete="current-password" required value={password} onChange={(evento) => setPassword(evento.target.value)} />
        </div>
        <button className="btn btn-primary login-boton" type="submit" disabled={ocupado}>
          <LogIn size={16} aria-hidden="true" /> {ocupado ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </main>
  );
}
