import { NextResponse, type NextRequest } from "next/server";

import { esDelVendedor, vendedorDeLaSesion } from "@/lib/auth/alcance";

import { adminClient, dateValue, numberValue, supabaseError } from "@/lib/supabase/api";
import { commercialZoneFromSource } from "@/lib/commercial-catalog";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const vendedor = vendedorDeLaSesion(request);
  const { data, error } = await adminClient()
    .from("cobranza_documentos")
    .select("*")
    .order("fecha_vencimiento", { ascending: true });
  if (error) return supabaseError(error);
  // Cada vendedor ve solo la cartera de sus clientes.
  const items = data.filter((d) => vendedor === null || esDelVendedor(vendedor, d.vendedor)).map((d) => ({
    document: d.documento,
    customer: d.cliente,
    zone: commercialZoneFromSource(d.zona ?? ""),
    seller: d.vendedor ?? "",
    balance: numberValue(d.saldo),
    dueDate: dateValue(d.fecha_vencimiento) ?? "",
  }));
  return NextResponse.json({ items, total: items.length });
}
