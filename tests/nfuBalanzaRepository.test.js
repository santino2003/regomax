const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('../test-support/loadModule');

test('NFU balanza: inserta el origen único, la categoría y el peso en la misma conexión y con fecha argentina', async t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-01-02T02:30:00Z') });
    const query = mock.fn(async () => ({ insertId: 42 }));
    const repository = loadModule('src/repositories/nfuRepository.js', { '../config/db': { query } });
    const connection = {};
    const id = await repository.insertarDesdeBalanza({ ingresoId: 7, fecha: new Date('2027-01-01T05:00:00Z'), cantidad: 20,
        responsable: 'operador', clienteId: 2, categoria: 'CNFU', tipo: 'Camion' }, connection);
    assert.equal(id, 42);
    const [sql, params, receivedConnection] = query.mock.calls[0].arguments;
    assert.match(sql, /INSERT INTO nfu/);
    assert.match(sql, /ingreso_balanza_id/);
    assert.deepEqual(params, ['2027-01-01 00:00:00', 20, 'operador', '23:30:00', 2, 'CNFU', 'Camion', 7]);
    assert.equal(receivedConnection, connection);
});

test('NFU balanza: no escribe sin transacción ni reintenta una inserción duplicada', async () => {
    const duplicate = Object.assign(new Error('Duplicado'), { code: 'ER_DUP_ENTRY' });
    const query = mock.fn(async () => { throw duplicate; });
    const repository = loadModule('src/repositories/nfuRepository.js', { '../config/db': { query } });
    const datos = { ingresoId: 7, fecha: new Date(), cantidad: 20, responsable: 'operador', clienteId: 2, categoria: 'NFU', tipo: 'Auto' };
    await assert.rejects(repository.insertarDesdeBalanza(datos, null), /transacción/);
    assert.equal(query.mock.callCount(), 0);
    await assert.rejects(repository.insertarDesdeBalanza(datos, {}), error => error === duplicate);
    assert.equal(query.mock.callCount(), 1);
});
