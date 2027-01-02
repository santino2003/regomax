-- Ejecutar una sola vez sobre una base existente, después de balanza_pesajes_table.sql.
-- Si ingresos_egresos se creó con el esquema actual, ya contiene las dos columnas:
-- en ese caso omitir el primer ALTER TABLE y ejecutar el resto.
-- No se modifican ni vuelven a sumar registros históricos de NFU.
ALTER TABLE ingresos_egresos
    ADD COLUMN cliente_nfu_id INT NULL,
    ADD COLUMN nfu_tipo VARCHAR(20) NULL,
    ADD INDEX idx_ingreso_cliente_nfu (cliente_nfu_id);

ALTER TABLE nfu
    ADD COLUMN ingreso_balanza_id INT NULL,
    ADD UNIQUE KEY uq_nfu_ingreso_balanza (ingreso_balanza_id),
    ADD CONSTRAINT fk_nfu_ingreso_balanza FOREIGN KEY (ingreso_balanza_id) REFERENCES ingresos_egresos (id);

-- Recuperar únicamente relaciones de cliente inequívocas; nunca adivinar por coincidencias parciales.
-- La agrupación y la comparación deben usar la misma collation, aunque las tablas sean distintas.
-- Si la ejecución falló aquí, retomar sólo este UPDATE: los ALTER anteriores pueden estar aplicados.
UPDATE ingresos_egresos ingreso
JOIN (
    SELECT empresa COLLATE utf8mb4_unicode_ci AS empresa, MIN(id) AS cliente_id FROM clientes_nfu
    GROUP BY empresa COLLATE utf8mb4_unicode_ci HAVING COUNT(*) = 1
) cliente ON cliente.empresa COLLATE utf8mb4_unicode_ci = ingreso.empresa COLLATE utf8mb4_unicode_ci
SET ingreso.cliente_nfu_id = cliente.cliente_id
WHERE ingreso.motivo IN ('CNFU/NFU', 'NFU', 'CNFU') AND ingreso.cliente_nfu_id IS NULL;
-- El motivo antiguo CNFU/NFU y el tipo desconocido se completan editando el ingreso.
