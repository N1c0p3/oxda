import { brotliDecompressSync } from "node:zlib";

/**
 * Formato de los bloques que arma contpaqi-agente/Bloques.cs: JSON por columnas comprimido con
 * Brotli. Una columna con un solo valor en todo el bloque viaja como { todas: valor }.
 * Enteros y decimales que JavaScript no representa exactos llegan como texto; los binarios, en base64.
 */
export type ValorContpaqi = string | number | boolean | null;
export type FilaContpaqi = Record<string, ValorContpaqi>;

type Contenido = { filas: number; columnas: Record<string, ValorContpaqi[] | { todas: ValorContpaqi }> };

/** Postgres entrega BYTEA como texto hexadecimal con prefijo \x. */
export function bytesDePostgres(valor: string) {
  if (!valor.startsWith("\\x")) throw new Error("Bloque de CONTPAQi con formato desconocido");
  return Buffer.from(valor.slice(2), "hex");
}

/** Con `columnas` solo se arman las pedidas, para no llenar la memoria con tablas de cien campos. */
export function abrirBloque(comprimido: Uint8Array, columnas?: readonly string[]): FilaContpaqi[] {
  const contenido = JSON.parse(brotliDecompressSync(comprimido).toString("utf8")) as Contenido;
  const filas: FilaContpaqi[] = Array.from({ length: contenido.filas }, () => ({}));
  for (const nombre of columnas ?? Object.keys(contenido.columnas)) {
    const valores = contenido.columnas[nombre];
    if (valores === undefined) throw new Error(`La columna ${nombre} no existe en la copia de CONTPAQi`);
    for (let i = 0; i < filas.length; i++) filas[i][nombre] = Array.isArray(valores) ? valores[i] : valores.todas;
  }
  return filas;
}
