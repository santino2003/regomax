const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('../test-support/loadModule');

function contexto() {
    const query = mock.fn(async sql => sql.startsWith('INSERT') ? { insertId: 9 } : sql.includes('COUNT(*)') ? [{ total: 2 }] : []);
    return { query, repository: loadModule('src/repositories/balanzaTicketRepository.js', { '../config/db': { query } }) };
}

test('Tickets repositorio: deriva los tickets sólo de vehículos ingresados y pagina sin incluir los que están en espera', async () => {
    const f = contexto();
    assert.equal(await f.repository.contar('pendientes'), 2);
    await f.repository.listar('pendientes', 25, 0);
    for (const { arguments: [sql] } of f.query.mock.calls) {
        assert.match(sql, /estado_ingreso = 'INGRESADO'/);
        assert.match(sql, /motivo IN \('NFU', 'CNFU', 'CNFU\/NFU', 'Logística', 'Basura', 'Acero'\)/);
        assert.match(sql, /final.id IS NULL AND egreso.id IS NULL/);
    }
    assert.match(f.query.mock.calls[1].arguments[0], /LIMIT 25 OFFSET 0/);
    await assert.rejects(f.repository.listar('todos', '1 OR 1=1', 0), /Paginación inválida/);
});

test('Tickets repositorio: mantiene los pesajes y los bloqueos en la conexión de la transacción', async () => {
    const f = contexto();
    const connection = {};
    await f.repository.obtenerPesajes(7, connection);
    assert.match(f.query.mock.calls[0].arguments[0], /FOR UPDATE/);
    const reading = { balanzaId: 'BALANZA-01', pesoKg: 980, taraKg: 0, tipoPeso: 'bruto',
        trama: '\u000210 000980000000', timestamp: '2026-12-30T15:00:00Z', receivedAt: '2026-12-30T15:00:00.100Z' };
    await f.repository.guardar(7, 'INICIAL', reading, 'operador', connection);
    const [sql, params, receivedConnection] = f.query.mock.calls[1].arguments;
    assert.match(sql, /INSERT INTO balanza_pesajes/);
    assert.deepEqual(params, [7, 'INICIAL', 'BALANZA-01', 980, 0, 'bruto', reading.trama, reading.timestamp, reading.receivedAt, 'operador']);
    assert.equal(receivedConnection, connection);
});

test('Pesajes repositorio: combina búsquedas parciales parametrizadas en el conteo y el listado', async () => {
    const f = contexto();
    const filtros = { patente: 'AB123', empresa: "Empresa O'Higgins" };
    await f.repository.contar('pendientes', filtros);
    await f.repository.listar('pendientes', 25, 0, filtros);
    for (const { arguments: [sql, params] } of f.query.mock.calls) {
        assert.match(sql, /ingreso.patente LIKE \?/);
        assert.match(sql, /ingreso.empresa LIKE \?/);
        assert.match(sql, /final.id IS NULL AND egreso.id IS NULL/);
        assert.deepEqual(params, ['%AB123%', '%Empresa%', "%O'Higgins%"]);
        assert.equal(sql.includes("O'Higgins"), false);
    }
});
