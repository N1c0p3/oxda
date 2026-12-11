"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";

export type OpcionBuscador = {
  valor: string;
  /** Texto que se muestra, por ejemplo "PAP-10 · Papa corte recto". */
  etiqueta: string;
  /** Línea secundaria opcional, como el almacén o la zona. */
  detalle?: string;
  /** Texto extra para buscar que no se muestra, como un código alterno. */
  busqueda?: string;
};

type Props = {
  opciones: OpcionBuscador[];
  valor: string;
  alCambiar: (valor: string) => void;
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
  required?: boolean;
  disabled?: boolean;
  /** Muestra la cruz para dejar el campo vacío. */
  permitirVacio?: boolean;
};

const MAX_RESULTADOS = 60;

function normalizar(texto: string) {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Campo con lupa que filtra la lista por nombre o código mientras se escribe. */
export default function BuscadorOpciones({
  opciones,
  valor,
  alCambiar,
  placeholder = "Buscar por nombre o código…",
  id,
  ariaLabel,
  required,
  disabled,
  permitirVacio,
}: Props) {
  const idLista = useId();
  const contenedor = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const lista = useRef<HTMLUListElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState("");
  const [activo, setActivo] = useState(0);
  const [posicion, setPosicion] = useState<{ top: number; left: number; width: number; arriba: boolean } | null>(null);

  const seleccionada = opciones.find((opcion) => opcion.valor === valor) ?? null;

  const indice = useMemo(
    () => opciones.map((opcion) => ({ opcion, clave: normalizar(`${opcion.etiqueta} ${opcion.detalle ?? ""} ${opcion.busqueda ?? ""}`) })),
    [opciones],
  );

  // Cada palabra escrita debe aparecer, en cualquier orden: "papa 10" encuentra "PAP-10 · Papa…".
  const coincidencias = useMemo(() => {
    const palabras = normalizar(texto).split(/\s+/).filter(Boolean);
    if (palabras.length === 0) return indice.map((item) => item.opcion);
    return indice.filter((item) => palabras.every((palabra) => item.clave.includes(palabra))).map((item) => item.opcion);
  }, [indice, texto]);
  const visibles = coincidencias.slice(0, MAX_RESULTADOS);

  const recalcular = () => {
    const caja = contenedor.current?.getBoundingClientRect();
    if (!caja) return;
    const espacioAbajo = window.innerHeight - caja.bottom;
    const arriba = espacioAbajo < 240 && caja.top > espacioAbajo;
    setPosicion({ top: arriba ? caja.top : caja.bottom, left: caja.left, width: caja.width, arriba });
  };

  // La lista vive fuera de la tarjeta para que nada la recorte; se recoloca al hacer scroll.
  useLayoutEffect(() => {
    if (!abierto) return;
    recalcular();
    window.addEventListener("scroll", recalcular, true);
    window.addEventListener("resize", recalcular);
    return () => {
      window.removeEventListener("scroll", recalcular, true);
      window.removeEventListener("resize", recalcular);
    };
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    const alHacerClic = (evento: MouseEvent) => {
      const objetivo = evento.target as Node;
      if (contenedor.current?.contains(objetivo) || lista.current?.contains(objetivo)) return;
      cerrar();
    };
    document.addEventListener("mousedown", alHacerClic);
    return () => document.removeEventListener("mousedown", alHacerClic);
  });

  useEffect(() => {
    lista.current?.querySelector<HTMLElement>(`[data-indice="${activo}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activo]);

  function abrir() {
    if (disabled) return;
    setTexto("");
    setActivo(Math.max(0, opciones.findIndex((opcion) => opcion.valor === valor)));
    setAbierto(true);
  }

  function cerrar() {
    setAbierto(false);
    setTexto("");
  }

  function elegir(opcion: OpcionBuscador) {
    alCambiar(opcion.valor);
    cerrar();
    campo.current?.blur();
  }

  function alTeclear(evento: React.KeyboardEvent<HTMLInputElement>) {
    if (evento.key === "ArrowDown" || evento.key === "ArrowUp") {
      evento.preventDefault();
      if (!abierto) return abrir();
      const paso = evento.key === "ArrowDown" ? 1 : -1;
      setActivo((actual) => Math.min(Math.max(actual + paso, 0), Math.max(visibles.length - 1, 0)));
    } else if (evento.key === "Enter") {
      if (!abierto) return;
      evento.preventDefault();
      const opcion = visibles[activo];
      if (opcion) elegir(opcion);
    } else if (evento.key === "Escape") {
      if (abierto) {
        evento.preventDefault();
        cerrar();
      }
    } else if (evento.key === "Tab") {
      cerrar();
    }
  }

  return (
    <div ref={contenedor} className={`buscador${disabled ? " buscador-deshabilitado" : ""}`}>
      <Search className="buscador-lupa" size={16} aria-hidden="true" />
      <input
        ref={campo}
        id={id}
        className="form-input buscador-campo"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={abierto}
        aria-controls={idLista}
        aria-autocomplete="list"
        aria-activedescendant={abierto && visibles[activo] ? `${idLista}-${activo}` : undefined}
        autoComplete="off"
        disabled={disabled}
        placeholder={seleccionada ? seleccionada.etiqueta : placeholder}
        value={abierto ? texto : seleccionada?.etiqueta ?? ""}
        onFocus={abrir}
        onClick={() => !abierto && abrir()}
        // Al salir del campo por cualquier vía (Tab, tocar otro campo) la lista se cierra.
        // Los clics en la lista no disparan blur porque usan preventDefault en mousedown.
        onBlur={cerrar}
        onChange={(evento) => {
          // Con la lista cerrada el campo muestra lo elegido; lo que se teclee empieza una búsqueda nueva.
          const escrito = evento.target.value;
          const mostrado = seleccionada?.etiqueta ?? "";
          setTexto(!abierto && mostrado && escrito.startsWith(mostrado) ? escrito.slice(mostrado.length) : escrito);
          setActivo(0);
          if (!abierto) setAbierto(true);
        }}
        onKeyDown={alTeclear}
      />
      {permitirVacio && valor && !disabled && (
        <button type="button" className="buscador-limpiar" aria-label="Quitar selección" onClick={() => alCambiar("")}>
          <X size={14} aria-hidden="true" />
        </button>
      )}
      {/* Mantiene la validación nativa del formulario cuando el campo es obligatorio. */}
      {required && (
        <input className="buscador-validacion" tabIndex={-1} aria-hidden="true" required value={valor} onChange={() => undefined} />
      )}
      {abierto && posicion && createPortal(
        <ul
          ref={lista}
          id={idLista}
          role="listbox"
          className="buscador-lista"
          style={{
            left: posicion.left,
            width: Math.max(posicion.width, 260),
            ...(posicion.arriba ? { bottom: window.innerHeight - posicion.top + 4 } : { top: posicion.top + 4 }),
          }}
        >
          {visibles.length === 0 && <li className="buscador-vacio">Sin coincidencias para “{texto}”.</li>}
          {visibles.map((opcion, posicionLista) => (
            <li
              key={opcion.valor}
              id={`${idLista}-${posicionLista}`}
              data-indice={posicionLista}
              role="option"
              aria-selected={opcion.valor === valor}
              className={`buscador-opcion${posicionLista === activo ? " activa" : ""}${opcion.valor === valor ? " elegida" : ""}`}
              onMouseEnter={() => setActivo(posicionLista)}
              onMouseDown={(evento) => {
                evento.preventDefault();
                elegir(opcion);
              }}
            >
              <span>{opcion.etiqueta}</span>
              {opcion.detalle && <small>{opcion.detalle}</small>}
            </li>
          ))}
          {coincidencias.length > MAX_RESULTADOS && (
            <li className="buscador-vacio">{coincidencias.length - MAX_RESULTADOS} más; escribe para acotar.</li>
          )}
        </ul>,
        document.body,
      )}
    </div>
  );
}
