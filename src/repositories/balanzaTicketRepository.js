const db = require('../config/db');

const from = `FROM ingresos_egresos ingreso
    LEFT JOIN ingresos_egresos egreso ON egreso.ingreso_id = ingreso.id
    LEFT JOIN balanza_pesajes inicial ON inicial.ingreso_id = ingreso.id AND inicial.etapa = 'INICIAL'
    LEFT JOIN balanza_pesajes final ON final.ingreso_id = ingreso.id AND final.etapa = 'FINAL'`;
const baseWhere = `ingreso.tipo_movimiento = 'INGRESO' AND ingreso.estado_ingreso = 'INGRESADO'
    AND ingreso.motivo IN ('NFU', 'CNFU', 'CNFU/NFU', 'Logística', 'Basura', 'Acero')`;

function where(estado, filtros) {
    let sql = baseWhere;
    if (estado === 'completados') sql += ' AND final.id IS NOT NULL';
    else if (estado !== 'todos') sql += ' AND final.id IS NULL AND egreso.id IS NULL';
    const params = [];
    for (const campo of ['patente', 'empresa']) {
        for (const termino of (filtros[campo] || '').split(/\s+/).filter(Boolean)) {
            sql += ` AND ingreso.${campo} LIKE ?`;
            params.push(`%${termino}%`);
        }
    }
    return { sql, params };
}

module.exports = {
    async contar(estado, filtros = {}) {
        const { sql, params } = where(estado, filtros);
        const [row] = await db.query(`SELECT COUNT(*) AS total ${from} WHERE ${sql}`, params);
        return Number(row.total);
    },
    async listar(estado, limite, offset, filtros = {}) {
        if (!Number.isSafeInteger(limite) || limite <= 0 || !Number.isSafeInteger(offset) || offset < 0) {
            throw new Error('Paginación inválida');
        }
        const { sql, params } = where(estado, filtros);
        return db.query(`SELECT ingreso.id, ingreso.motivo, ingreso.nombre, ingreso.apellido, ingreso.patente,
            ingreso.empresa, ingreso.fecha_movimiento, egreso.id AS egreso_id,
            inicial.peso_kg AS peso_inicial_kg, inicial.tara_kg AS tara_inicial_kg,
            inicial.tipo_peso AS tipo_inicial, inicial.fecha_confirmacion AS fecha_inicial,
            inicial.responsable AS responsable_inicial, inicial.balanza_id AS balanza_inicial,
            final.peso_kg AS peso_final_kg, final.tara_kg AS tara_final_kg,
            final.tipo_peso AS tipo_final, final.fecha_confirmacion AS fecha_final,
            final.responsable AS responsable_final, final.balanza_id AS balanza_final
            ${from} WHERE ${sql}
            ORDER BY ingreso.fecha_movimiento DESC, ingreso.id DESC LIMIT ${limite} OFFSET ${offset}`, params);
    },
    async obtenerPesajes(ingresoId, connection) {
        return db.query('SELECT * FROM balanza_pesajes WHERE ingreso_id = ? FOR UPDATE', [ingresoId], connection);
    },
    async guardar(ingresoId, etapa, reading, responsable, connection) {
        const result = await db.query(`INSERT INTO balanza_pesajes
            (ingreso_id, etapa, balanza_id, peso_kg, tara_kg, tipo_peso, trama,
             timestamp_lectura, timestamp_recepcion, responsable)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [ingresoId, etapa, reading.balanzaId, reading.pesoKg, reading.taraKg, reading.tipoPeso,
            reading.trama, reading.timestamp, reading.receivedAt, responsable], connection);
        return { id: result.insertId, ingresoId, etapa, ...reading, responsable };
    }
};
