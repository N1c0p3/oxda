import { NextResponse, type NextRequest } from "next/server";

import { EQUIPO } from "@/lib/auth/usuarios";
import { commercialZoneFromSource, normalizeCatalogText } from "@/lib/commercial-catalog";
import { loadSalesRows } from "@/lib/sales-history";
import { adminClient, numberValue, supabaseError } from "@/lib/supabase/api";

export const dynamic = "force-dynamic";

const MAX_ASIGNACIONES = 500;

type Cliente = { id: number; codigo_externo: string | null; nombre_comercial: string; zona_comercial: string | null; vendedor: string | null };

/** "GAMALIEL" → "Gamaliel"; los del equipo llevan su nombre completo. */
function nombreVendedor(clave: string) {
  const integrante = EQUIPO.find((persona) => normalizeCatalogText(persona.asesor) === clave);
  return integrante?.nombre ?? clave.charAt(0) + clave.slice(1).toLowerCase();
}

/**
 * La cartera liga cada documento al cliente por nombre, y hay nombres repetidos
 * ("EVENTUAL" es varios clientes). Solo se cuentan los nombres que son de un único cliente.
 */
function nombresUnicos(clientes: Pick<Cliente, "nombre_comercial">[]) {
  const veces = new Map<string, number>();
  for (const cliente of clientes) {
    const nombre = normalizeCatalogText(cliente.nombre_comercial);
    veces.set(nombre, (veces.get(nombre) ?? 0) + 1);
  }
  return new Set([...veces].filter(([, total]) => total === 1).map(([nombre]) => nombre));
}

/** Vendedores a los que se puede asignar: el equipo de Gama y los que ya aparecen en clientes. */
function vendedoresValidos(clientes: Pick<Cliente, "vendedor">[]) {
  const claves = new Set(EQUIPO.map((persona) => normalizeCatalogText(persona.asesor)));
  for (const cliente of clientes) if (cliente.vendedor?.trim()) claves.add(normalizeCatalogText(cliente.vendedor));
  return claves;
}

export async function GET() {
  const client = adminClient();
  const [clientesResult, documentosResult, ventas] = await Promise.all([
    client
      .from("clientes")
      .select("id, codigo_externo, nombre_comercial, zona_comercial, vendedor")
      .not("codigo_externo", "is", null)
      .order("nombre_comercial", { ascending: true }),
    client.from("cobranza_documentos").select("cliente, saldo"),
    loadSalesRows(),
  ]);
  if (clientesResult.error) return supabaseError(clientesResult.error);
  if (documentosResult.error) return supabaseError(documentosResult.error);
  const clientes = clientesResult.data as Cliente[];

  // Venta y última compra por cliente, para repartir con idea de cuánto pesa cada uno.
  const ventaPorCodigo = new Map<string, { venta: number; ultimaCompra: string }>();
  for (const fila of ventas) {
    const actual = ventaPorCodigo.get(fila.customerCode) ?? { venta: 0, ultimaCompra: "" };
    actual.venta += fila.net;
    if (fila.date > actual.ultimaCompra) actual.ultimaCompra = fila.date;
    ventaPorCodigo.set(fila.customerCode, actual);
  }
  const saldoPorNombre = new Map<string, number>();
  for (const documento of documentosResult.data) {
    const nombre = normalizeCatalogText(documento.cliente);
    saldoPorNombre.set(nombre, (saldoPorNombre.get(nombre) ?? 0) + numberValue(documento.saldo));
  }

  const claves = vendedoresValidos(clientes);
  const unicos = nombresUnicos(clientes);
  const equipo = new Set(EQUIPO.map((persona) => normalizeCatalogText(persona.asesor)));
  return NextResponse.json({
    clientes: clientes.map((cliente) => {
      const venta = ventaPorCodigo.get(normalizeCatalogText(cliente.codigo_externo ?? ""));
      return {
        id: cliente.id,
        codigo: cliente.codigo_externo ?? "",
        nombre: cliente.nombre_comercial,
        zona: commercialZoneFromSource(cliente.zona_comercial ?? "") || (cliente.zona_comercial ?? ""),
        vendedor: cliente.vendedor?.trim() ? normalizeCatalogText(cliente.vendedor) : "",
        venta: venta?.venta ?? 0,
        ultimaCompra: venta?.ultimaCompra ?? "",
        saldo: unicos.has(normalizeCatalogText(cliente.nombre_comercial)) ? saldoPorNombre.get(normalizeCatalogText(cliente.nombre_comercial)) ?? 0 : 0,
      };
    }),
    // Primero el equipo de Gama, luego los demás por nombre.
    vendedores: [...claves]
      .map((clave) => ({ clave, nombre: nombreVendedor(clave), equipo: equipo.has(clave) }))
      .sort((a, b) => Number(b.equipo) - Number(a.equipo) || a.nombre.localeCompare(b.nombre, "es")),
  });
}

/**
 * Cambia el vendedor de uno o varios clientes. También mueve los documentos de cartera
 * de esos clientes, porque la cartera guarda su propio vendedor por documento; los de
 * nombres repetidos se dejan como están para no mover la cartera de otro cliente.
 * Cuerpo: { asignaciones: [{ id, vendedor }] } con vendedor "" para dejarlo sin vendedor.
 */
export async function PATCH(request: NextRequest) {
  const payload = (await request.json().catch(() => ({}))) as { asignaciones?: Array<{ id?: unknown; vendedor?: unknown }> };
  const asignaciones = payload.asignaciones ?? [];
  if (!Array.isArray(asignaciones) || asignaciones.length === 0 || asignaciones.length > MAX_ASIGNACIONES) {
    return NextResponse.json({ error: "Indica de 1 a 500 clientes" }, { status: 400 });
  }

  const client = adminClient();
  const { data: todos, error } = await client.from("clientes").select("id, nombre_comercial, vendedor");
  if (error) return supabaseError(error);
  const porId = new Map((todos as Pick<Cliente, "id" | "nombre_comercial" | "vendedor">[]).map((cliente) => [cliente.id, cliente]));
  const validos = vendedoresValidos(todos as Pick<Cliente, "vendedor">[]);
  const unicos = nombresUnicos(todos as Pick<Cliente, "nombre_comercial">[]);

  // Agrupa por vendedor destino para hacer una actualización por grupo.
  const grupos = new Map<string, number[]>();
  for (const asignacion of asignaciones) {
    const id = Number(asignacion.id);
    const vendedor = normalizeCatalogText(typeof asignacion.vendedor === "string" ? asignacion.vendedor : "");
    if (!Number.isInteger(id) || !porId.has(id)) return NextResponse.json({ error: "Cliente no encontrado" }, { status: 404 });
    if (vendedor && !validos.has(vendedor)) return NextResponse.json({ error: `Vendedor no válido: ${vendedor}` }, { status: 400 });
    grupos.set(vendedor, [...(grupos.get(vendedor) ?? []), id]);
  }

  const { data: documentos, error: documentosError } = await client.from("cobranza_documentos").select("id, cliente");
  if (documentosError) return supabaseError(documentosError);

  let documentosMovidos = 0;
  const ahora = new Date().toISOString();
  for (const [vendedor, ids] of grupos) {
    const { error: fallo } = await client.from("clientes").update({ vendedor: vendedor || null, updated_at: ahora }).in("id", ids);
    if (fallo) return supabaseError(fallo);
    // La cartera liga el documento al cliente por nombre.
    const nombres = new Set(ids.map((id) => normalizeCatalogText(porId.get(id)?.nombre_comercial ?? "")).filter((nombre) => unicos.has(nombre)));
    const idsDocumentos = documentos.filter((documento) => nombres.has(normalizeCatalogText(documento.cliente))).map((documento) => documento.id);
    if (idsDocumentos.length) {
      const { error: falloCartera } = await client.from("cobranza_documentos").update({ vendedor: vendedor || null }).in("id", idsDocumentos);
      if (falloCartera) return supabaseError(falloCartera);
      documentosMovidos += idsDocumentos.length;
    }
  }

  return NextResponse.json({ actualizados: asignaciones.length, documentosMovidos });
}
