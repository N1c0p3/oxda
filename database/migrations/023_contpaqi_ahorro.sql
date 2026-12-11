-- Ahorro de Supabase para la copia de CONTPAQi:
-- * el inventario solo escribe las tablas que cambiaron,
-- * una vuelta sin cambios cuesta una lectura y una escritura (resumen),
-- * las tablas principales se copian primero, por si se alcanza el límite de espacio,
-- * las funciones solo las puede llamar el servidor (service role).

-- Orden de copia: primero lo que OXDA usa (documentos, partidas, catálogos y contabilidad),
-- después el resto de menor a mayor.
CREATE OR REPLACE FUNCTION contpaqi_prioridad(p_tabla TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT CASE lower(p_tabla)
        WHEN 'admdocumentos' THEN 1
        WHEN 'admmovimientos' THEN 2
        WHEN 'admclientes' THEN 3
        WHEN 'admproductos' THEN 4
        WHEN 'admalmacenes' THEN 5
        WHEN 'admagentes' THEN 6
        WHEN 'admconceptos' THEN 7
        WHEN 'admexistenciacosto' THEN 8
        WHEN 'admdomicilios' THEN 9
        WHEN 'polizas' THEN 10
        WHEN 'movimientospoliza' THEN 11
        WHEN 'cuentas' THEN 12
        WHEN 'saldoscuentas' THEN 13
        ELSE 100
    END;
$$;

CREATE OR REPLACE FUNCTION contpaqi_tablas_pedidas()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('base', t.base, 'tabla', t.tabla, 'generacion', t.generacion)
                              ORDER BY contpaqi_prioridad(t.tabla), t.filas, t.base, t.tabla), '[]')
    FROM contpaqi_tablas t
    WHERE t.sincronizar;
$$;

CREATE OR REPLACE FUNCTION contpaqi_registrar_inventario(p_tablas JSONB)
RETURNS JSONB
LANGUAGE sql
AS $$
    INSERT INTO contpaqi_tablas AS t (base, tabla, producto, filas, tamano_mb, columnas, llave, sincronizar, vista_at)
    SELECT x->>'base', x->>'tabla', x->>'producto', COALESCE((x->>'filas')::BIGINT, 0), (x->>'tamanoMb')::NUMERIC,
           COALESCE(x->'columnas', '[]'), COALESCE(x->'llave', '[]'),
           (x->>'producto') IN ('comercial', 'contabilidad', 'general') AND COALESCE((x->>'filas')::BIGINT, 0) <= 250000,
           NOW()
    FROM jsonb_array_elements(p_tablas) AS x
    ON CONFLICT (base, tabla) DO UPDATE SET
        producto = EXCLUDED.producto,
        filas = EXCLUDED.filas,
        tamano_mb = EXCLUDED.tamano_mb,
        columnas = EXCLUDED.columnas,
        llave = EXCLUDED.llave,
        vista_at = EXCLUDED.vista_at
    -- Sin cambios no se escribe nada.
    WHERE (t.producto, t.filas, t.tamano_mb, t.columnas, t.llave)
          IS DISTINCT FROM (EXCLUDED.producto, EXCLUDED.filas, EXCLUDED.tamano_mb, EXCLUDED.columnas, EXCLUDED.llave);

    SELECT contpaqi_tablas_pedidas();
$$;

-- Cierra una vuelta del programa puente en una sola llamada: estado del equipo y de las
-- tablas que cambiaron o fallaron.
CREATE OR REPLACE FUNCTION contpaqi_resumen(p JSONB)
RETURNS VOID
LANGUAGE sql
AS $$
    UPDATE contpaqi_tablas t SET
        filas_sincronizadas = CASE WHEN x->>'error' IS NULL THEN (x->>'filas')::BIGINT ELSE t.filas_sincronizadas END,
        sincronizada_at = CASE WHEN x->>'error' IS NULL THEN NOW() ELSE t.sincronizada_at END,
        error = x->>'error'
    FROM jsonb_array_elements(COALESCE(p->'tablas', '[]')) AS x
    WHERE t.base = x->>'base' AND t.tabla = x->>'tabla';

    SELECT contpaqi_latido(p - 'tablas');
$$;

CREATE OR REPLACE FUNCTION contpaqi_espacio_mb()
RETURNS NUMERIC
LANGUAGE sql
STABLE
AS $$
    SELECT round(pg_total_relation_size('contpaqi_filas') / 1048576.0, 1);
$$;

-- Supabase expone las funciones de public a anon y authenticated. Estas solo las usa el servidor.
REVOKE EXECUTE ON FUNCTION contpaqi_prioridad(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_tablas_pedidas() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_registrar_inventario(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_guardar_filas(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_borrar_filas(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_latido(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_resumen(JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_espacio_mb() FROM PUBLIC, anon, authenticated;
