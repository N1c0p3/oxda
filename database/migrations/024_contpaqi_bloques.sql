-- Copia completa de CONTPAQi en bloques comprimidos: mismo contenido, una fracción del espacio.
-- Cada bloque reúne filas de un rango de llaves en JSON por columnas, comprimido con Brotli por el
-- programa puente (contpaqi-agente/Bloques.cs) y leído por lib/contpaqi/bloques.ts.
-- Requiere OxdaContpaqi.exe 2.0.0 o posterior.

CREATE TABLE IF NOT EXISTS contpaqi_bloques (
    base TEXT NOT NULL,
    tabla TEXT NOT NULL,
    bloque TEXT NOT NULL,
    filas INTEGER NOT NULL,
    datos BYTEA NOT NULL,
    actualizado_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (base, tabla, bloque)
);

ALTER TABLE contpaqi_bloques ENABLE ROW LEVEL SECURITY;

-- Los datos ya llegan comprimidos: Postgres no debe intentar comprimirlos otra vez.
ALTER TABLE contpaqi_bloques ALTER COLUMN datos SET STORAGE EXTERNAL;
-- Reutilizar pronto el espacio de los bloques reemplazados evita que la tabla crezca.
ALTER TABLE contpaqi_bloques SET (
    autovacuum_vacuum_scale_factor = 0.02, autovacuum_vacuum_threshold = 20,
    toast.autovacuum_vacuum_scale_factor = 0.02, toast.autovacuum_vacuum_threshold = 200
);

CREATE OR REPLACE FUNCTION contpaqi_guardar_bloques(p_base TEXT, p_tabla TEXT, p_bloques JSONB)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH guardados AS (
        INSERT INTO contpaqi_bloques AS b (base, tabla, bloque, filas, datos, actualizado_at)
        SELECT p_base, p_tabla, x->>'id', (x->>'filas')::INTEGER, decode(x->>'datos', 'base64'), NOW()
        FROM jsonb_array_elements(p_bloques) AS x
        ON CONFLICT (base, tabla, bloque) DO UPDATE
            SET filas = EXCLUDED.filas, datos = EXCLUDED.datos, actualizado_at = NOW()
        RETURNING 1
    )
    SELECT COUNT(*)::INTEGER FROM guardados;
$$;

CREATE OR REPLACE FUNCTION contpaqi_borrar_bloques(p_base TEXT, p_tabla TEXT, p_bloques JSONB)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH borrados AS (
        DELETE FROM contpaqi_bloques b
        WHERE b.base = p_base AND b.tabla = p_tabla
          AND b.bloque IN (SELECT jsonb_array_elements_text(p_bloques))
        RETURNING 1
    )
    SELECT COUNT(*)::INTEGER FROM borrados;
$$;

CREATE OR REPLACE FUNCTION contpaqi_espacio_mb()
RETURNS NUMERIC
LANGUAGE sql
STABLE
AS $$
    SELECT round(pg_total_relation_size('contpaqi_bloques') / 1048576.0, 1);
$$;

REVOKE EXECUTE ON FUNCTION contpaqi_guardar_bloques(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_borrar_bloques(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION contpaqi_espacio_mb() FROM PUBLIC, anon, authenticated;

-- El formato anterior (una fila JSONB por registro) solo se retira si nunca recibió datos.
DO $$
BEGIN
    IF to_regclass('contpaqi_filas') IS NULL THEN RETURN; END IF;
    IF EXISTS (SELECT 1 FROM contpaqi_filas) THEN
        RAISE NOTICE 'contpaqi_filas tiene datos y se conserva; bórrala cuando la copia nueva esté completa.';
        RETURN;
    END IF;
    DROP FUNCTION IF EXISTS contpaqi_guardar_filas(TEXT, TEXT, JSONB);
    DROP FUNCTION IF EXISTS contpaqi_borrar_filas(TEXT, TEXT, JSONB);
    DROP TABLE contpaqi_filas;
END $$;
