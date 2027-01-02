const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('../test-support/loadModule');
const { createBalanzaService } = require('../src/services/balanzaService');
const { balanzasConfig } = require('../src/config/balanzas');
const { withTransaction } = require('../src/utils/transaction');

function conectarBalanzaReal(f, trama = '\u000210 000980000000') {
    let time = Date.parse(f.data.timestamp);
    const config = balanzasConfig({ BALANZAS_IDS: 'BALANZA-01', NODE_ENV: 'production' });
    const service = createBalanzaService(config, { now: () => time });
    const client = {};
    function send() {
        assert.equal(service.receive(Buffer.from(JSON.stringify({ balanzaId: 'BALANZA-01', trama,
            timestamp: new Date(time).toISOString(), simulation: false })), client), null);
    }
    send();
    f.balanza.requireConfirmableReading.mock.mockImplementation((id, timestamp) => service.requireConfirmableReading(id, timestamp));
    return { service, send, advance: ms => { time += ms; } };
}

function contexto() {
    const connection = {};
    let committed = false;
    const db = { withTransaction: mock.fn(async work => {
        const result = await work(connection);
        committed = true;
        return result;
    }) };
    const ingreso = { id: 7, tipo_movimiento: 'INGRESO', estado_ingreso: 'INGRESADO', motivo: 'NFU',
        cliente_nfu_id: 2, nfu_tipo: 'Camion', fecha_movimiento: new Date('2026-12-30T14:00:00Z') };
    const movimientos = { obtenerParaEgreso: mock.fn(async () => ingreso), obtenerEgreso: mock.fn(async () => null) };
    const repository = {
        contar: mock.fn(async () => 1), listar: mock.fn(async () => []), obtenerPesajes: mock.fn(async () => []),
        guardar: mock.fn(async (id, etapa, reading, responsable) => ({ id: 42, ingresoId: id, etapa, ...reading, responsable }))
    };
    const reading = { balanzaId: 'BALANZA-01', pesoKg: 980, taraKg: 0, tipoPeso: 'bruto',
        trama: '\u000210 000980000000', timestamp: '2026-12-30T15:00:00.000Z', receivedAt: '2026-12-30T15:00:00.001Z' };
    const balanza = { requireConfirmableReading: mock.fn(() => reading) };
    const events = { emit: mock.fn(() => assert.equal(committed, true, 'No emitir antes de confirmar la transacción')) };
    const nfu = { registrarIngresoDesdeBalanza: mock.fn(async (ingreso, cantidad) => ({ id: cantidad ? 99 : null, cantidad, categoria: ingreso.motivo })) };
    const { createBalanzaTicketService } = loadModule('src/services/balanzaTicketService.js', {
        '../config/db': db, '../repositories/balanzaTicketRepository': repository,
        '../repositories/movimientoIngresoRepository': movimientos, './balanzaTicketEvents': events, './nfuService': nfu
    });
    const data = { etapa: 'INICIAL', balanzaId: 'BALANZA-01', timestamp: reading.timestamp };
    return { service: createBalanzaTicketService(balanza), db, connection, ingreso, movimientos, repository, balanza, reading, events, data, nfu };
}

test('Tickets: confirma el peso inicial exclusivamente desde la balanza y notifica después del commit', async () => {
    const f = contexto();
    const result = await f.service.confirmar('7', { ...f.data, pesoKg: 999999, responsable: 'intruso' }, 'operador');
    assert.equal(result.pesoKg, 980);
    assert.equal(result.responsable, 'operador');
    assert.deepEqual(f.repository.guardar.mock.calls[0].arguments, [7, 'INICIAL', f.reading, 'operador', f.connection]);
    assert.deepEqual(f.movimientos.obtenerParaEgreso.mock.calls[0].arguments, [7, f.connection]);
    assert.deepEqual(f.movimientos.obtenerEgreso.mock.calls[0].arguments, [7, f.connection]);
    assert.deepEqual(f.repository.obtenerPesajes.mock.calls[0].arguments, [7, f.connection]);
    assert.deepEqual(f.balanza.requireConfirmableReading.mock.calls[0].arguments, ['BALANZA-01', f.data.timestamp]);
    assert.deepEqual(f.events.emit.mock.calls[0].arguments, ['changed']);
    assert.equal(f.nfu.registrarIngresoDesdeBalanza.mock.callCount(), 0);
});

test('NFU/CNFU: al pesar la salida suma una vez la diferencia de ambos brutos, con la categoría del ingreso', async () => {
    for (const motivo of ['NFU', 'CNFU']) {
        const f = contexto();
        f.ingreso.motivo = motivo;
        // Entrada: neto 980 + tara 120 = bruto 1100. Salida: bruto 980. Diferencia: 120.
        const pesajes = [{ etapa: 'INICIAL', peso_kg: '980.000', tara_kg: '120.000', tipo_peso: 'neto', timestamp_lectura: '2026-12-30T14:00:00Z' }];
        f.repository.obtenerPesajes.mock.mockImplementation(async () => pesajes);
        f.repository.guardar.mock.mockImplementation(async (id, etapa, reading) => {
            pesajes.push({ etapa });
            return { id: 42, etapa, ...reading };
        });
        const result = await f.service.confirmar(7, { ...f.data, etapa: 'FINAL', cantidad: 999999, categoria: 'Otra', cliente_id: 88 }, 'operador');
        assert.deepEqual(f.nfu.registrarIngresoDesdeBalanza.mock.calls[0].arguments, [f.ingreso, 120, 'operador', f.connection]);
        assert.deepEqual(result.nfu, { id: 99, cantidad: 120, categoria: motivo });
        await assert.rejects(f.service.confirmar(7, { ...f.data, etapa: 'FINAL' }, 'operador'), /ya fue confirmado/);
        assert.equal(f.nfu.registrarIngresoDesdeBalanza.mock.callCount(), 1);
    }
});

test('NFU/CNFU: si falla el ingreso de material se revierte la transacción del pesaje final', async () => {
    const f = contexto();
    for (const name of ['beginTransaction', 'commit', 'rollback', 'release']) f.connection[name] = mock.fn(async () => {});
    f.db.withTransaction.mock.mockImplementation(work => withTransaction({ getConnection: async () => f.connection }, work));
    f.repository.obtenerPesajes.mock.mockImplementation(async () => [{ etapa: 'INICIAL', peso_kg: 1200, tara_kg: 0, tipo_peso: 'bruto', timestamp_lectura: '2026-12-30T14:00:00Z' }]);
    f.nfu.registrarIngresoDesdeBalanza.mock.mockImplementation(async () => { throw new Error('Fallo SQL NFU'); });
    await assert.rejects(f.service.confirmar(7, { ...f.data, etapa: 'FINAL' }, 'operador'), /Fallo SQL NFU/);
    assert.equal(f.repository.guardar.mock.callCount(), 1);
    assert.equal(f.connection.rollback.mock.callCount(), 1);
    assert.equal(f.connection.commit.mock.callCount(), 0);
    assert.equal(f.events.emit.mock.callCount(), 0);
});

test('Pesajes: otros motivos no suman material en NFU al confirmar la salida', async () => {
    for (const motivo of ['Logística', 'Basura', 'Acero']) {
        const f = contexto();
        f.ingreso.motivo = motivo;
        f.repository.obtenerPesajes.mock.mockImplementation(async () => [{ etapa: 'INICIAL', timestamp_lectura: '2026-12-30T14:00:00Z' }]);
        await f.service.confirmar(7, { ...f.data, etapa: 'FINAL' }, 'operador');
        assert.equal(f.nfu.registrarIngresoDesdeBalanza.mock.callCount(), 0);
    }
});

test('Tickets: sólo admite los cuatro motivos vehiculares después de dar ingreso', async () => {
    for (const motivo of ['NFU', 'CNFU', 'CNFU/NFU', 'Logística', 'Basura', 'Acero']) {
        const f = contexto();
        f.ingreso.motivo = motivo;
        assert.equal((await f.service.confirmar(7, f.data, 'operador')).etapa, 'INICIAL');
    }
    for (const cambio of [
        { motivo: 'Proveedor' }, { motivo: 'Visita' }, { motivo: 'Personal' }, { motivo: 'Otro' },
        { estado_ingreso: 'EN_ESPERA' }, { tipo_movimiento: 'EGRESO' }
    ]) {
        const f = contexto();
        Object.assign(f.ingreso, cambio);
        await assert.rejects(f.service.confirmar(7, f.data, 'operador'), { status: 409 });
        assert.equal(f.repository.guardar.mock.callCount(), 0);
        assert.equal(f.events.emit.mock.callCount(), 0);
    }
});

test('Tickets: no permite pesar un ingreso inexistente ni un vehículo ya egresado', async () => {
    const missing = contexto();
    missing.movimientos.obtenerParaEgreso.mock.mockImplementation(async () => null);
    await assert.rejects(missing.service.confirmar(7, missing.data, 'operador'), { status: 404 });
    const departed = contexto();
    departed.movimientos.obtenerEgreso.mock.mockImplementation(async () => ({ id: 9 }));
    await assert.rejects(departed.service.confirmar(7, departed.data, 'operador'), /egreso registrado/);
    assert.equal(departed.repository.guardar.mock.callCount(), 0);
});

test('Tickets: exige el inicial antes del final y rechaza sobrescribir cualquiera de las etapas', async () => {
    const f = contexto();
    await assert.rejects(f.service.confirmar(7, { ...f.data, etapa: 'FINAL' }, 'operador'), /Primero/);
    for (const etapa of ['INICIAL', 'FINAL']) {
        const duplicate = contexto();
        duplicate.repository.obtenerPesajes.mock.mockImplementation(async () => [{ etapa }]);
        await assert.rejects(duplicate.service.confirmar(7, { ...duplicate.data, etapa }, 'operador'), /ya fue confirmado/);
        assert.equal(duplicate.repository.guardar.mock.callCount(), 0);
    }
});

test('Tickets: exige para el final una lectura posterior a la inicial y conserva su valor real', async () => {
    const f = contexto();
    f.repository.obtenerPesajes.mock.mockImplementation(async () => [{ etapa: 'INICIAL', timestamp_lectura: f.reading.timestamp }]);
    await assert.rejects(f.service.confirmar(7, { ...f.data, etapa: 'FINAL' }, 'operador'), /posterior/);
    f.repository.obtenerPesajes.mock.mockImplementation(async () => [{ etapa: 'INICIAL', peso_kg: 1200, tara_kg: 0, tipo_peso: 'bruto', timestamp_lectura: '2026-12-30T14:00:00.000Z' }]);
    assert.equal((await f.service.confirmar(7, { ...f.data, etapa: 'FINAL' }, 'operador')).pesoKg, 980);
});

test('Tickets: revalida la lectura después de esperar los bloqueos de base y evita confirmar datos vencidos o inseguros', async () => {
    for (const message of ['lectura vencida', 'peso fuera de rango', 'peso fuera de equilibrio', 'balanza desconectada']) {
        const f = contexto();
        f.balanza.requireConfirmableReading.mock.mockImplementation(() => {
            assert.equal(f.repository.obtenerPesajes.mock.callCount(), 1);
            throw Object.assign(new Error(message), { statusCode: 409 });
        });
        await assert.rejects(f.service.confirmar(7, f.data, 'operador'), { message, statusCode: 409 });
        assert.equal(f.repository.guardar.mock.callCount(), 0);
        assert.equal(f.events.emit.mock.callCount(), 0);
    }
});

test('Tickets: rechaza una lectura que cambió desde la visualizada y no notifica si falla el guardado', async () => {
    const changed = contexto();
    conectarBalanzaReal(changed);
    await assert.rejects(changed.service.confirmar(7, { ...changed.data, timestamp: '2026-12-30T14:00:00Z' }, 'operador'), /lectura cambió/);
    assert.equal(changed.repository.guardar.mock.callCount(), 0);
    const failed = contexto();
    failed.repository.guardar.mock.mockImplementation(async () => { throw new Error('Fallo SQL'); });
    await assert.rejects(failed.service.confirmar(7, failed.data, 'operador'), /Fallo SQL/);
    assert.equal(failed.events.emit.mock.callCount(), 0);
});

test('Pesajes: confirma cero con la lectura más reciente aunque el agente retransmita mientras se esperan los bloqueos', async () => {
    for (const etapa of ['INICIAL', 'FINAL']) {
        const f = contexto();
        const balanza = conectarBalanzaReal(f, '\u000210 000000000000');
        f.repository.obtenerPesajes.mock.mockImplementation(async () => {
            balanza.advance(2000);
            balanza.send();
            return etapa === 'FINAL' ? [{ etapa: 'INICIAL', peso_kg: 0, tara_kg: 0, tipo_peso: 'bruto', timestamp_lectura: '2026-12-30T14:00:00.000Z' }] : [];
        });
        const result = await f.service.confirmar(7, { ...f.data, etapa }, 'operador');
        assert.equal(result.pesoKg, 0);
        assert.equal(result.taraKg, 0);
        assert.notEqual(result.timestamp, f.data.timestamp);
        assert.equal(result.timestamp, balanza.service.get('BALANZA-01').timestamp);
        assert.equal(f.repository.guardar.mock.callCount(), 1);
        assert.equal(f.events.emit.mock.callCount(), 1);
    }
});

test('Tickets: rechaza entradas malformadas antes de acceder a la base de datos', async () => {
    const f = contexto();
    for (const id of [null, {}, '0', '-1', '1 OR 1=1', Number.MAX_SAFE_INTEGER + 1]) {
        await assert.rejects(f.service.confirmar(id, f.data, 'operador'), { status: 400 });
    }
    for (const data of [null, {}, { ...f.data, etapa: 'OTRA' }, { ...f.data, balanzaId: null }, { ...f.data, timestamp: 'ayer' }]) {
        await assert.rejects(f.service.confirmar(7, data, 'operador'), { status: 400 });
    }
    await assert.rejects(f.service.confirmar(7, f.data, ''), { status: 400 });
    assert.equal(f.db.withTransaction.mock.callCount(), 0);
});

test('Tickets: pagina el listado, conserva ceros y calcula diferencias a partir del peso bruto', async () => {
    const f = contexto();
    f.repository.contar.mock.mockImplementation(async () => 26);
    f.repository.listar.mock.mockImplementation(async () => [
        { id: 1, peso_inicial_kg: '980.000', tara_inicial_kg: '120.000', tipo_inicial: 'neto',
            peso_final_kg: '960.000', tara_final_kg: '0.000', tipo_final: 'bruto' },
        { id: 2, peso_inicial_kg: '0.000', tara_inicial_kg: '0.000', tipo_inicial: 'bruto', peso_final_kg: null },
        { id: 3, peso_inicial_kg: null, peso_final_kg: null, egreso_id: 8 }
    ]);
    const data = await f.service.listar({ estado: 'todos', page: '99' });
    assert.deepEqual(f.repository.listar.mock.calls[0].arguments, ['todos', 25, 25, {}]);
    assert.equal(data.pagina, 2);
    assert.equal(data.tickets[0].peso_bruto_inicial_kg, 1100);
    assert.equal(data.tickets[0].diferencia_kg, 140);
    assert.equal(data.tickets[0].estado, 'COMPLETADO');
    assert.equal(data.tickets[1].peso_bruto_inicial_kg, 0);
    assert.equal(data.tickets[1].estado, 'PENDIENTE_FINAL');
    assert.equal(data.tickets[1].diferencia_kg, null);
    assert.equal(data.tickets[2].estado, 'EGRESADO_INCOMPLETO');
    await assert.rejects(f.service.listar({ estado: 'otro' }), { status: 400 });
});

test('Pesajes: admite los tamaños de los otros listados y limita cantidades inválidas', async () => {
    for (const [limit, paginas] of [[10, 15], [25, 6], [50, 3], [100, 2]]) {
        const f = contexto();
        f.repository.contar.mock.mockImplementation(async () => 150);
        const result = await f.service.listar({ estado: 'pendientes', limit: String(limit), page: '2' });
        assert.deepEqual(f.repository.listar.mock.calls[0].arguments, ['pendientes', limit, limit, {}]);
        assert.equal(result.limite, limit);
        assert.equal(result.paginas, paginas);
        assert.equal(result.pagina, 2);
    }
    for (const limit of ['0', '-1', '100000', 'abc', '10; DROP TABLE balanza_pesajes']) {
        const f = contexto();
        const result = await f.service.listar({ limit });
        assert.equal(result.limite, 25);
        assert.deepEqual(f.repository.listar.mock.calls[0].arguments, ['pendientes', 25, 0, {}]);
    }
});

test('Pesajes: combina patente y empresa y usa los mismos filtros al contar y listar', async () => {
    const f = contexto();
    const result = await f.service.listar({ patente: ' ab123 ', empresa: ' Empresa Norte ', estado: 'completados' });
    const filtros = { patente: 'AB123', empresa: 'Empresa Norte' };
    assert.deepEqual(f.repository.contar.mock.calls[0].arguments, ['completados', filtros]);
    assert.deepEqual(f.repository.listar.mock.calls[0].arguments, ['completados', 25, 0, filtros]);
    assert.deepEqual(result.filtros, filtros);
});

test('Pesajes: rechaza filtros malformados antes de consultar la base de datos', async () => {
    for (const query of [
        { patente: ['AB123'] }, { empresa: {} }, { patente: 'X'.repeat(21) },
        { empresa: 'X'.repeat(256) }, { patente: 'AB\n123' }, { empresa: 'Empresa\u0000Norte' }
    ]) {
        const f = contexto();
        await assert.rejects(f.service.listar(query), { status: 400 });
        assert.equal(f.repository.contar.mock.callCount(), 0);
        assert.equal(f.repository.listar.mock.callCount(), 0);
    }
});
