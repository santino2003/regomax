-- Ejecutar una sola vez antes de iniciar la versión con vehículos en espera.
-- Los movimientos existentes conservan su ingreso y su fecha original.
-- Personal continúa ingresando directamente.
ALTER TABLE ingresos_egresos
    ADD COLUMN estado_ingreso ENUM('EN_ESPERA', 'INGRESADO') NOT NULL DEFAULT 'INGRESADO',
    ADD COLUMN fecha_espera TIMESTAMP NULL DEFAULT NULL;
