const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { loadModule, dispatch } = require('../test-support/loadModule');

function contexto() {
    const users = {
        admin: { username: 'admin', role: 'admin' },
        operador: { username: 'operador', permissions: { 'balanzas:operate': true } },
        ingresos: { username: 'ingresos', permissions: { 'ingresos:create': true } },
        lector: { username: 'lector' }, falso: { username: 'falso', permissions: { 'balanzas:operate': 'true' } },
        denegado: { username: 'denegado', permissions: { 'balanzas:operate': false } }
    };
    const auth = loadModule('src/middleware/auth.js', { '../utils/hash': { verifyToken: token => users[token] } });
    const service = { listar: mock.fn(async () => ({ tickets: [], total: 0 })), confirmar: mock.fn(async () => ({ id: 5, pesoKg: 980 })) };
    const { createBalanzaTicketRoutes } = loadModule('src/routes/balanzaTicketRoutes.js', { '../middleware/auth': auth });
    const router = createBalanzaTicketRoutes(service);
    const request = (token, method = 'GET', body = {}) => dispatch(router, {
        method, url: method === 'GET' ? '/' : '/7/pesajes', originalUrl: '/api/balanzas/tickets',
        headers: token ? { authorization: `Bearer ${token}` } : {}, body, query: { estado: 'pendientes', page: '2' }
    });
    return { service, request };
}

test('Tickets API: exige el permiso de balanzas y no admite sólo el permiso de ingresos', async () => {
    const f = contexto();
    for (const method of ['GET', 'POST']) {
        assert.equal((await f.request(null, method)).status, 401);
        for (const token of ['lector', 'falso', 'denegado', 'ingresos']) assert.equal((await f.request(token, method)).status, 403);
    }
    assert.equal(f.service.listar.mock.callCount(), 0);
    assert.equal(f.service.confirmar.mock.callCount(), 0);
});

test('Tickets API: permite al operador y al administrador y usa el usuario autenticado', async () => {
    const f = contexto();
    for (const token of ['operador', 'admin']) {
        assert.equal((await f.request(token)).status, 200);
        assert.equal((await f.request(token, 'POST', { etapa: 'INICIAL', responsable: 'intruso' })).status, 201);
    }
    assert.deepEqual(f.service.listar.mock.calls[0].arguments, [{ estado: 'pendientes', page: '2' }]);
    assert.deepEqual(f.service.confirmar.mock.calls[0].arguments, ['7', { etapa: 'INICIAL', responsable: 'intruso' }, 'operador']);
});

test('Tickets API: conserva los conflictos del servicio y la validación de la balanza', async () => {
    const f = contexto();
    for (const statusKey of ['status', 'statusCode']) {
        f.service.confirmar.mock.mockImplementation(async () => { throw Object.assign(new Error('Lectura vencida'), { [statusKey]: 409 }); });
        assert.deepEqual(await f.request('operador', 'POST'), { status: 409, data: { success: false, error: 'Lectura vencida' } });
    }
});
