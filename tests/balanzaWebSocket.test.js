const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const express = require('express');
const cookieParser = require('cookie-parser');
const { WebSocket } = require('ws');
const { loadModule } = require('../test-support/loadModule');
const { balanzasConfig } = require('../src/config/balanzas');
const { createBalanzaService } = require('../src/services/balanzaService');
const { attachBalanzaWebSocket } = require('../src/services/balanzaWebSocket');
const { authenticateBalanzaViewer } = require('../src/middleware/balanzaWebSocketAuth');

async function contexto(t, env = {}) {
  let time = Date.parse('2026-12-26T15:32:04.739Z');
  const config = balanzasConfig({ REGOMAX_TOKEN: 'secreto-prueba', BALANZAS_IDS: 'BALANZA-01,BALANZA-02', NODE_ENV: 'production', ...env });
  const service = createBalanzaService(config, { now: () => time });
  const userExpires = Math.floor(time / 1000) + 60;
  // Se ejercita el middleware existente sin cargar .env, bcrypt ni credenciales reales.
  const auth = loadModule('src/middleware/auth.js', {
    '../utils/hash': { verifyToken: token => token === 'jwt-prueba' && time < userExpires * 1000
      ? { username: 'operador', exp: userExpires, role: env.ADMIN ? 'admin' : 'user',
        permissions: { 'balanzas:operate': env.NO_BALANZAS_PERMISSION ? undefined : env.BALANZAS_ALLOWED ?? true,
          'ingresos:create': env.INGRESOS_ONLY === true } } : null }
  });
  const { createBalanzaRoutes } = loadModule('src/routes/balanzaRoutes.js', { '../middleware/auth': auth });
  const app = express();
  app.use(cookieParser());
  app.use('/api/balanzas', createBalanzaRoutes(service));
  const server = http.createServer(app);
  const logs = [];
  const ticketEvents = new EventEmitter();
  const transport = attachBalanzaWebSocket(server, service, config, {
    ticketEvents,
    now: () => time,
    authenticateViewer: req => authenticateBalanzaViewer(req, auth.verifyToken),
    logger: { info: message => logs.push(message), warn: message => logs.push(message) }
  });
  t.after(async () => {
    transport.close();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  async function connect(options = {}) {
    const connected = once(transport.wss, 'connection');
    const client = new WebSocket(`ws://127.0.0.1:${port}/api/balanzas`, { ...options, headers: { Authorization: `Bearer ${config.token}` } });
    await once(client, 'open');
    const [peer] = await connected;
    return { client, peer };
  }
  async function viewer({ includeTicketEvents = false } = {}) {
    const connected = once(transport.viewers, 'connection');
    const client = new WebSocket(`ws://127.0.0.1:${port}/api/balanzas/live`, {
      headers: { Cookie: 'token=jwt-prueba', Origin: `http://127.0.0.1:${port}` }
    });
    const messages = [];
    const waiting = [];
    client.on('message', data => {
      const message = JSON.parse(data.toString());
      if (message.type === 'tickets_changed' && !includeTicketEvents) return;
      const resolve = waiting.shift();
      if (resolve) resolve(message);
      else messages.push(message);
    });
    await once(client, 'open');
    const [peer] = await connected;
    return { client, peer, next: () => messages.length ? Promise.resolve(messages.shift()) : new Promise(resolve => waiting.push(resolve)) };
  }
  async function send(socket, changes = {}) {
    const message = once(socket.peer, 'message');
    socket.client.send(JSON.stringify({ balanzaId: 'BALANZA-01', trama: '\u000210 000980000000', timestamp: new Date(time).toISOString(), simulation: false, ...changes }));
    await message;
  }
  async function disconnect(socket) {
    const closed = once(socket.peer, 'close');
    socket.client.close();
    await closed;
  }
  function request(path = '/api/balanzas', headers = { Authorization: 'Bearer jwt-prueba' }) {
    return new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, path, headers, agent: false }, res => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { data += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, data: JSON.parse(data) }));
      }).on('error', reject);
    });
  }
  function rejected(headers = {}, path = '/api/balanzas') {
    return new Promise((resolve, reject) => {
      const client = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { Origin: `http://127.0.0.1:${port}`, ...headers } });
      client.on('error', () => {});
      client.once('open', () => { client.terminate(); reject(new Error('Handshake aceptado inesperadamente')); });
      client.once('unexpected-response', (req, res) => {
        res.resume();
        client.terminate();
        resolve(res.statusCode);
      });
    });
  }
  return { service, transport, config, logs, ticketEvents, connect, viewer, send, disconnect, request, rejected, advance: ms => { time += ms; } };
}

test('WebSocket balanzas: autentica y recibe datos en el mismo puerto que la API protegida', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  assert.equal((await f.request('/api/balanzas', {})).status, 401);
  assert.equal((await f.request('/api/balanzas', { Authorization: 'Bearer secreto-prueba' })).status, 401);
  const initial = await f.request();
  assert.equal(initial.status, 200);
  assert.equal(initial.data.length, 2);
  assert.equal(initial.data[0].connected, false);
  assert.equal((await f.request('/api/balanzas/BALANZA-01/peso')).status, 503);
  assert.equal((await f.request('/api/balanzas/OTRA/peso')).status, 404);
  const socket = await f.connect();
  await f.send(socket);
  const result = await f.request('/api/balanzas/BALANZA-01/peso');
  assert.equal(result.status, 200);
  assert.equal(result.data.connected, true);
  assert.equal(result.data.trama, '\u000210 000980000000');
  assert.equal(result.data.pesoKg, 980);
  assert.equal(result.data.taraKg, 0);
  assert.equal(result.data.puedeConfirmar, true);
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal((await f.request('/api/balanzas', { Cookie: 'token=jwt-prueba' })).status, 200);
  f.advance(500);
  await f.send(socket, { trama: '\u000210 000000000000' });
  assert.equal((await f.request('/api/balanzas/BALANZA-01/peso')).data.trama, '\u000210 000000000000');
  f.advance(5000);
  const stale = await f.request('/api/balanzas/BALANZA-01/peso');
  assert.equal(stale.status, 503);
  assert.equal(stale.data.trama, null);
  assert.equal(stale.data.pesoKg, null);
  assert.equal(stale.data.puedeConfirmar, false);
  assert.equal(stale.data.connected, true);
  assert.equal((await f.request()).data[0].trama, null);
  assert.ok(f.logs.every(message => !message.includes(f.config.token)));
});

test('WebSocket balanzas: rechaza tokens incorrectos, ausentes y rutas ajenas durante el handshake', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  for (const headers of [{}, { Authorization: 'Bearer incorrecto' }, { Authorization: 'Basic secreto-prueba' }]) {
    assert.equal(await f.rejected(headers), 401);
  }
  assert.equal(await f.rejected({ Authorization: 'Bearer secreto-prueba' }, '/otra-ruta'), 404);
  assert.equal(f.transport.wss.clients.size, 0);
});

test('WebSocket balanzas: deshabilita el handshake si no está configurado REGOMAX_TOKEN', { timeout: 10000 }, async t => {
  const f = await contexto(t, { REGOMAX_TOKEN: '' });
  assert.equal(await f.rejected({ Authorization: 'Bearer ' }), 401);
});

test('WebSocket balanzas: descarta mensajes inválidos sin modificar la lectura y limita los logs', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const socket = await f.connect();
  await f.send(socket);
  const original = f.service.get('BALANZA-01');
  f.advance(500);
  for (const changes of [{ simulation: true }, { timestamp: '2020-01-01T00:00:00.000Z' }, { balanzaId: 'OTRA' }, { trama: null }]) {
    await f.send(socket, changes);
  }
  const received = once(socket.peer, 'message');
  socket.client.send('{');
  await received;
  assert.deepEqual(f.service.get('BALANZA-01'), original);
  assert.equal(f.logs.length, 2); // Una conexión y una advertencia limitada.
});

test('WebSocket balanzas: detecta desconexión y admite reconexión del agente', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const first = await f.connect();
  await f.send(first);
  await f.disconnect(first);
  assert.equal(f.service.get('BALANZA-01').connected, false);
  const second = await f.connect();
  f.advance(500);
  await f.send(second);
  assert.equal(f.service.get('BALANZA-01').connected, true);
  assert.equal((await f.request('/api/balanzas/BALANZA-01/peso')).status, 200);
});

test('WebSocket balanzas: cierra mensajes que superan el tamaño máximo', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const socket = await f.connect();
  const closed = once(socket.client, 'close');
  socket.client.send('x'.repeat(f.config.maxPayload + 1));
  const [code] = await closed;
  assert.equal(code, 1009);
  assert.equal(f.service.get('BALANZA-01').fresh, false);
});

test('WebSocket balanzas: responde al ping del agente con pong', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const socket = await f.connect();
  const pong = once(socket.client, 'pong');
  socket.client.ping('heartbeat');
  assert.equal((await pong)[0].toString(), 'heartbeat');
});

test('WebSocket balanzas: marca desconectado al agente que no responde al heartbeat', { timeout: 10000 }, async t => {
  const f = await contexto(t, { BALANZAS_HEARTBEAT_MS: '100' });
  const socket = await f.connect({ autoPong: false });
  await f.send(socket);
  const closed = once(socket.peer, 'close');
  await closed;
  assert.equal(f.service.get('BALANZA-01').connected, false);
  assert.ok(f.logs.some(message => message.includes('Balanza desconectada')));
});

test('Vista WebSocket: autentica con la sesión y recibe estado inicial, lecturas y desconexión sin consultas REST', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const viewer = await f.viewer();
  const initial = await viewer.next();
  assert.equal(initial.type, 'balanzas');
  assert.equal(initial.maxAgeMs, 5000);
  assert.equal(initial.balanzas[0].connected, false);
  assert.equal(initial.balanzas[0].fresh, false);
  assert.equal(JSON.stringify(initial).includes(f.config.token), false);
  const agent = await f.connect();
  await f.send(agent);
  const received = await viewer.next();
  assert.equal(received.balanzas[0].trama, '\u000210 000980000000');
  assert.equal(received.balanzas[0].pesoKg, 980);
  assert.equal(received.balanzas[0].puedeConfirmar, true);
  assert.equal(received.balanzas[0].connected, true);
  f.advance(500);
  await f.send(agent, { trama: '\u000210 000000000000' });
  assert.equal((await viewer.next()).balanzas[0].trama, '\u000210 000000000000');
  await f.disconnect(agent);
  assert.equal((await viewer.next()).balanzas[0].connected, false);
  const reconnected = await f.connect();
  f.advance(500);
  await f.send(reconnected);
  assert.equal((await viewer.next()).balanzas[0].connected, true);
});

test('Vista WebSocket: rechaza sesiones inválidas, el secreto del agente y orígenes ajenos', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const path = '/api/balanzas/live';
  for (const headers of [{}, { Cookie: 'token=invalido' }, { Authorization: 'Bearer secreto-prueba' }]) {
    assert.equal(await f.rejected(headers, path), 401);
  }
  assert.equal(await f.rejected({ Cookie: 'token=jwt-prueba', Origin: 'https://ajeno.example' }, path), 403);
  assert.equal(await f.rejected({ Cookie: 'token=jwt-prueba', Origin: '' }, path), 403);
  assert.equal(f.transport.viewers.clients.size, 0);
});

test('Vista WebSocket: comunica el vencimiento aunque el agente siga conectado sin enviar lecturas', { timeout: 10000 }, async t => {
  const f = await contexto(t, { BALANZAS_MAX_AGE_MS: '100' });
  const viewer = await f.viewer();
  await viewer.next();
  const agent = await f.connect();
  await f.send(agent);
  assert.equal((await viewer.next()).balanzas[0].fresh, true);
  f.advance(100);
  const stale = await viewer.next();
  assert.equal(stale.balanzas[0].fresh, false);
  assert.equal(stale.balanzas[0].trama, null);
  assert.equal(stale.balanzas[0].connected, true);
});

test('Vista WebSocket: cierra la conexión de usuario al vencer su JWT', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const viewer = await f.viewer();
  await viewer.next();
  const agent = await f.connect();
  const closed = once(viewer.client, 'close');
  f.advance(60000);
  await f.send(agent);
  assert.equal((await closed)[0], 1008);
});

test('Vista WebSocket: la conexión de consulta no permite publicar lecturas', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const viewer = await f.viewer();
  await viewer.next();
  const closed = once(viewer.client, 'close');
  viewer.client.send(JSON.stringify({ balanzaId: 'BALANZA-01', trama: 'inventada' }));
  assert.equal((await closed)[0], 1008);
  assert.equal(f.service.get('BALANZA-01').timestamp, null);
});

test('Vista WebSocket: transmite los estados inseguros y bloquea la confirmación también en REST', { timeout: 10000 }, async t => {
  const f = await contexto(t);
  const viewer = await f.viewer();
  await viewer.next();
  const agent = await f.connect();
  await f.send(agent, { trama: '\u00021?(000980000120\r\n' });
  const reading = (await viewer.next()).balanzas[0];
  assert.equal(reading.pesoKg, -980);
  assert.equal(reading.taraKg, 120);
  assert.equal(reading.estable, false);
  assert.equal(reading.fueraDeRango, true);
  assert.equal(reading.tipoPeso, 'neto');
  assert.equal(reading.teclaAD, true);
  assert.equal(reading.puedeConfirmar, false);
  const api = await f.request('/api/balanzas/BALANZA-01/peso');
  assert.equal(api.status, 200, 'El estado sigue siendo consultable aunque no permita confirmar');
  assert.equal(api.data.puedeConfirmar, false);
});

test('Tickets WebSocket: avisa los cambios a usuarios con permiso de balanzas sin requerir ingresos', { timeout: 10000 }, async t => {
  const allowed = await contexto(t);
  const viewer = await allowed.viewer({ includeTicketEvents: true });
  assert.equal((await viewer.next()).type, 'balanzas');
  assert.deepEqual(await viewer.next(), { type: 'tickets_changed' });
  allowed.ticketEvents.emit('changed');
  assert.deepEqual(await viewer.next(), { type: 'tickets_changed' });
});

test('Permiso de balanzas: rechaza REST y WebSocket con sólo ingresos, permiso ausente o valor distinto de true', { timeout: 10000 }, async t => {
  for (const permission of [undefined, false, 'true', 1]) {
    const f = await contexto(t, { BALANZAS_ALLOWED: permission, NO_BALANZAS_PERMISSION: permission === undefined, INGRESOS_ONLY: true });
    assert.equal((await f.request()).status, 403);
    assert.equal((await f.request('/api/balanzas/BALANZA-01/peso')).status, 403);
    assert.equal(await f.rejected({ Cookie: 'token=jwt-prueba' }, '/api/balanzas/live'), 403);
    assert.equal(f.transport.viewers.clients.size, 0);
    const agent = await f.connect();
    await f.send(agent);
    assert.equal(f.service.get('BALANZA-01').pesoKg, 980, 'La autenticación del agente conserva su token propio');
  }
});

test('Permiso de balanzas: el administrador conserva acceso sin permiso explícito ni permiso de ingresos', { timeout: 10000 }, async t => {
  const f = await contexto(t, { BALANZAS_ALLOWED: false, ADMIN: true });
  assert.equal((await f.request()).status, 200);
  const viewer = await f.viewer({ includeTicketEvents: true });
  assert.equal((await viewer.next()).type, 'balanzas');
  assert.equal((await viewer.next()).type, 'tickets_changed');
});
