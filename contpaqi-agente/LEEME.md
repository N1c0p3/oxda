# Programa puente OXDA ↔ CONTPAQi

Copia los datos de CONTPAQi hacia OXDA cada 15 minutos. Solo lee: usa un usuario de
SQL Server con permiso `db_datareader` y no puede modificar nada en CONTPAQi.

## Instalar en el equipo de CONTPAQi

1. Copia `dist/OxdaContpaqi.exe` al equipo donde está SQL Server de CONTPAQi.
2. Dale doble clic y acepta el permiso de administrador. Si Windows muestra "Windows
   protegió su PC", elige **Más información → Ejecutar de todas formas**.
3. Confirma la instancia de SQL Server (normalmente `.\COMPAC`). El programa entra con tu
   sesión de Windows; si esa sesión no es administradora de SQL Server, pide la contraseña
   de `sa`. Solo se usa en ese momento para crear el usuario `oxda_lectura`; no se guarda.
4. Pega el token `CONTPAQI_SYNC_TOKEN`.
5. Espera la primera sincronización y revisa el avance en OXDA → Administración → CONTPAQi.

La tarea programada `OXDA\Sincronizar CONTPAQi` corre como SYSTEM, sin ventanas, mientras
el equipo esté encendido. Si se apaga, se pone al día cuando vuelve a encender.

## Comandos

| Comando | Para qué |
|---|---|
| `OxdaContpaqi.exe` | Instala o reconfigura |
| `OxdaContpaqi.exe diagnostico` | Muestra lo que ve en SQL Server, sin enviar nada |
| `OxdaContpaqi.exe sincronizar` | Envía los cambios (lo usa la tarea programada) |
| `OxdaContpaqi.exe desinstalar` | Quita la tarea programada |

Configuración, estado y registros: `C:\ProgramData\OXDA\Contpaqi\`. La contraseña y el
token se guardan cifrados con DPAPI del equipo.

## Cómo viajan y se guardan los datos

Se copia todo, sin omitir columnas ni valores. Las filas se agrupan en bloques por rango de
llave, en JSON por columnas comprimido con Brotli (`Bloques.cs`), y OXDA los guarda así en
`contpaqi_bloques`. Solo se reenvía el bloque que cambió. En una base real de Comercial,
557,750 filas ocuparon 17 MB en Postgres en lugar de 346 MB de JSON.

Para leer una tabla desde OXDA usa `leerTabla(base, tabla, columnas)` de
`lib/contpaqi/store.ts`; con SQL directo en Supabase los bloques no se pueden consultar.

La versión 2.0.0 requiere la migración `024_contpaqi_bloques.sql` y OXDA actualizado antes
de instalarla. Las versiones 1.x no son compatibles.

Si dan de alta una empresa nueva en CONTPAQi, vuelve a ejecutar el instalador para darle
permiso de lectura; el panel de OXDA avisa cuando hay bases sin permiso.

## Compilar

```bash
dotnet publish -c Release -r win-x64 --self-contained -p:PublishSingleFile=true \
  -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true -o dist
```

Para probar sin SQL Server: `OXDA_CONTPAQI_DIR=<carpeta> OxdaContpaqi sincronizar --simulacion datos.json`.
