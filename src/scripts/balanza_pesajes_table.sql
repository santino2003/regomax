-- Ejecutar antes de habilitar tickets en Balanzas. Guarda sólo los dos pesajes confirmados.
CREATE TABLE IF NOT EXISTS balanza_pesajes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    ingreso_id INT NOT NULL,
    etapa ENUM('INICIAL', 'FINAL') NOT NULL,
    balanza_id VARCHAR(64) NOT NULL,
    peso_kg DECIMAL(12,3) NOT NULL,
    tara_kg DECIMAL(12,3) NOT NULL,
    tipo_peso ENUM('bruto', 'neto') NOT NULL,
    trama VARCHAR(32) NOT NULL,
    timestamp_lectura VARCHAR(24) NOT NULL COMMENT 'ISO UTC enviado por el agente',
    timestamp_recepcion VARCHAR(24) NOT NULL COMMENT 'ISO UTC de recepción en el backend',
    fecha_confirmacion TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    responsable VARCHAR(100) NOT NULL,
    UNIQUE KEY uq_balanza_pesaje_etapa (ingreso_id, etapa),
    CONSTRAINT fk_balanza_pesaje_ingreso FOREIGN KEY (ingreso_id) REFERENCES ingresos_egresos (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
