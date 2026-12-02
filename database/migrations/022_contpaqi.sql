-- Copia de solo lectura de CONTPAQi. El programa puente (contpaqi-agente/) corre en el equipo
-- de CONTPAQi y envía los cambios a /api/contpaqi/agente. Todas las tablas quedan con RLS y sin
-- políticas: solo la service role del servidor las usa.

CREATE TABLE IF NOT EXISTS contpaqi_tablas (
    base TEXT NOT NULL,
    tabla TEXT NOT NULL,
    producto TEXT NOT NULL,
    filas BIGINT NOT NULL DEFAULT 0,
    tamano_mb NUMERIC(12,2),
    columnas JSONB NOT NULL DEFAULT '[]',
    llave JSONB NOT NULL DEFAULT '[]',
    sincronizar BOOLEAN NOT NULL,
    -- Sube cada vez que OXDA vacía la tabla, para que el programa puente la reenvíe completa.
    generacion INTEGER NOT NULL DEFAULT 1,
    filas_sincronizadas BIGINT,
    sincronizada_at TIMESTAMPTZ,
    error TEXT,
    vista_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (base, tabla)
);

CREATE TABLE IF NOT EXISTS contpaqi_filas (
    base TEXT NOT NULL,
    tabla TEXT NOT NULL,
    llave TEXT NOT NULL,
    datos JSONB NOT NULL,
    actualizado_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (base, tabla, llave)
);

CREATE TABLE IF NOT EXISTS contpaqi_agente (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    equipo TEXT,
    version TEXT,
    administrador BOOLEAN,
    sin_acceso JSONB NOT NULL DEFAULT '[]',
    ultimo_contacto TIMESTAMPTZ,
    ultima_sync TIMESTAMPTZ,
    ultimo_error TEXT,
    duracion_segundos INTEGER
);

ALTER TABLE contpaqi_tablas ENABLE ROW LEVEL SECURITY;
ALTER TABLE contpaqi_filas ENABLE ROW LEVEL SECURITY;
ALTER TABLE contpaqi_agente ENABLE ROW LEVEL SECURITY;

-- Registra lo que el programa puente ve y responde qué tablas copiar. Las tablas nuevas se
-- copian si son de Comercial, Contabilidad o bases generales y no pasan de 250 mil filas.
-- Nóminas queda apagada: trae sueldos y datos personales, y Dirección decide si se activa.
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
        vista_at = EXCLUDED.vista_at;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('base', t.base, 'tabla', t.tabla, 'generacion', t.generacion) ORDER BY t.base, t.tabla), '[]')
    FROM contpaqi_tablas t
    WHERE t.sincronizar;
$$;

CREATE OR REPLACE FUNCTION contpaqi_guardar_filas(p_base TEXT, p_tabla TEXT, p_filas JSONB)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH guardadas AS (
        INSERT INTO contpaqi_filas AS f (base, tabla, llave, datos, actualizado_at)
        SELECT p_base, p_tabla, x->>'llave', x->'datos', NOW()
        FROM jsonb_array_elements(p_filas) AS x
        ON CONFLICT (base, tabla, llave) DO UPDATE SET datos = EXCLUDED.datos, actualizado_at = NOW()
        WHERE f.datos IS DISTINCT FROM EXCLUDED.datos
        RETURNING 1
    )
    SELECT COUNT(*)::INTEGER FROM guardadas;
$$;

CREATE OR REPLACE FUNCTION contpaqi_borrar_filas(p_base TEXT, p_tabla TEXT, p_llaves JSONB)
RETURNS INTEGER
LANGUAGE sql
AS $$
    WITH borradas AS (
        DELETE FROM contpaqi_filas f
        WHERE f.base = p_base AND f.tabla = p_tabla
          AND f.llave IN (SELECT jsonb_array_elements_text(p_llaves))
        RETURNING 1
    )
    SELECT COUNT(*)::INTEGER FROM borradas;
$$;

CREATE OR REPLACE FUNCTION contpaqi_latido(p JSONB)
RETURNS VOID
LANGUAGE sql
AS $$
    INSERT INTO contpaqi_agente AS a (id, equipo, version, administrador, sin_acceso, ultimo_contacto, ultima_sync, ultimo_error, duracion_segundos)
    VALUES (1, p->>'equipo', p->>'version', (p->>'administrador')::BOOLEAN, COALESCE(p->'sinAcceso', '[]'), NOW(),
            CASE WHEN p ? 'duracionSegundos' THEN NOW() END, p->>'error', (p->>'duracionSegundos')::INTEGER)
    ON CONFLICT (id) DO UPDATE SET
        equipo = EXCLUDED.equipo,
        version = EXCLUDED.version,
        administrador = COALESCE(EXCLUDED.administrador, a.administrador),
        sin_acceso = CASE WHEN p ? 'sinAcceso' THEN EXCLUDED.sin_acceso ELSE a.sin_acceso END,
        ultimo_contacto = NOW(),
        ultima_sync = COALESCE(EXCLUDED.ultima_sync, a.ultima_sync),
        ultimo_error = CASE WHEN p ? 'duracionSegundos' THEN EXCLUDED.ultimo_error ELSE a.ultimo_error END,
        duracion_segundos = COALESCE(EXCLUDED.duracion_segundos, a.duracion_segundos);
$$;
