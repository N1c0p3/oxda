#!/usr/bin/env node
// Genera contraseñas de respaldo para entrar a OXDA cuando Supabase no responde.
// Uso: node scripts/accesos_respaldo.mjs
// Escribe ACCESOS_RESPALDO en .env.local (también va en Vercel) y las contraseñas en
// .env.accesos-respaldo, que Git ignora.

import { randomBytes, scryptSync } from "crypto";
import { chmodSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CUENTAS = [
  ["juan", "contador"],
  ["angeles", "logistica"],
  ["gama", "ventas"],
  ["direccion", "direccion"],
];

const lineas = [];
const entradas = CUENTAS.map(([usuario, perfil]) => {
  const password = randomBytes(12).toString("base64url");
  const sal = randomBytes(16);
  lineas.push(`${usuario}=${password}`);
  return `${usuario}:${perfil}:${sal.toString("base64url")}:${scryptSync(password, sal, 32).toString("base64url")}`;
});

const archivoClaves = resolve(root, ".env.accesos-respaldo");
writeFileSync(archivoClaves, `${lineas.join("\n")}\n`);
chmodSync(archivoClaves, 0o600);

const archivoEnv = resolve(root, ".env.local");
const actual = readFileSync(archivoEnv, "utf-8");
const linea = `ACCESOS_RESPALDO=${entradas.join(";")}`;
const nuevo = /^ACCESOS_RESPALDO=.*$/m.test(actual)
  ? actual.replace(/^ACCESOS_RESPALDO=.*$/m, linea)
  : `${actual.trimEnd()}\n\n# Login de emergencia cuando Supabase no responde. Va también en Vercel.\n${linea}\n`;
writeFileSync(archivoEnv, nuevo);

console.log("Listo: ACCESOS_RESPALDO en .env.local y contraseñas en .env.accesos-respaldo.");
