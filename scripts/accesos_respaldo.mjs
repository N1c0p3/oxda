#!/usr/bin/env node
// Genera contraseñas de respaldo para entrar a OXDA cuando Supabase no responde.
// Uso: node scripts/accesos_respaldo.mjs           conserva las contraseñas que ya existen
//                                                  y solo genera las de cuentas nuevas
//      node scripts/accesos_respaldo.mjs --todas   genera todas de nuevo
// Escribe ACCESOS_RESPALDO en .env.local (también va en Vercel) y las contraseñas en
// .env.accesos-respaldo, que Git ignora.

import { randomBytes, scryptSync } from "crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CUENTAS = [
  ["juan", "contador"],
  ["angeles", "logistica"],
  ["gama", "ventas"],
  ["direccion", "direccion"],
  ["antonio", "vendedor"],
  ["gilberto", "vendedor"],
  ["gabriela", "vendedor"],
  ["mario", "vendedor"],
];

const archivoClaves = resolve(root, ".env.accesos-respaldo");
const anteriores = new Map(
  !process.argv.includes("--todas") && existsSync(archivoClaves)
    ? readFileSync(archivoClaves, "utf-8").split(/\r?\n/).filter(Boolean).map((linea) => {
        const separador = linea.indexOf("=");
        return [linea.slice(0, separador), linea.slice(separador + 1)];
      })
    : [],
);

const lineas = [];
const nuevas = [];
const entradas = CUENTAS.map(([usuario, perfil]) => {
  const password = anteriores.get(usuario) ?? randomBytes(12).toString("base64url");
  if (!anteriores.has(usuario)) nuevas.push(usuario);
  const sal = randomBytes(16);
  lineas.push(`${usuario}=${password}`);
  return `${usuario}:${perfil}:${sal.toString("base64url")}:${scryptSync(password, sal, 32).toString("base64url")}`;
});

writeFileSync(archivoClaves, `${lineas.join("\n")}\n`);
chmodSync(archivoClaves, 0o600);

const archivoEnv = resolve(root, ".env.local");
const actual = readFileSync(archivoEnv, "utf-8");
const linea = `ACCESOS_RESPALDO=${entradas.join(";")}`;
const nuevo = /^ACCESOS_RESPALDO=.*$/m.test(actual)
  ? actual.replace(/^ACCESOS_RESPALDO=.*$/m, linea)
  : `${actual.trimEnd()}\n\n# Login de emergencia cuando Supabase no responde. Va también en Vercel.\n${linea}\n`;
writeFileSync(archivoEnv, nuevo);

console.log(`Listo: ACCESOS_RESPALDO en .env.local y contraseñas en .env.accesos-respaldo.`);
console.log(nuevas.length ? `Contraseñas nuevas: ${nuevas.join(", ")}. Las demás se conservaron.` : "No había cuentas nuevas; se conservaron todas.");
