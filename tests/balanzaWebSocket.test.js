const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const express = require('express');
const cookieParser = require('cookie-parser');
const { WebSocket } = require('ws');
const { loadModule } = require('../test-support/loadModule');
const { balanzasConfig } = require('../src/config/balanzas');
const { createBalanzaService } = require('../src/services/balanzaService');
const { attachBalanzaWebSocket } = require('../src/services/balanzaWebSocket');

async function contexto(t, env = {}) {
  let time = Date.parse('2026-12-26T15:32:04.739Z');
  const config = balanzasConfig({ REGOMAX_TOKEN: 'secreto-prueba', BALANZAS_IDS: 'BALANZA-01,BALANZA-02', NODE_ENV: 'production', ...env });
  const service = createBalanzaService(config, { now: () => time });
  // Se ejercita el middleware existente sin cargar .env, bcrypt ni credenciales reales.
  const auth = loadModule('src/middleware/auth.js', {
    '../utils/hash': { verifyToken: token => token === 'jwt-prueba' ? { username: 'operador' } : null }
  });
  const { createBalanzaRoutes } = loadModule('src/routes/balanzaRoutes.js', { '../middleware/auth': auth });
  const app = express();
  app.use(cookieParser());
  app.use('/api/balanzas', createBalanzaRoutes(service));
  const server = http.createServer(app);
  const logs = [];
  const transport = attachBalanzaWebSocket(server, service, config, {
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
      const client = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
      client.on('error', () => {});
      client.once('open', () => { client.terminate(); reject(new Error('Handshake aceptado inesperadamente')); });
      client.once('unexpected-response', (req, res) => {
        res.resume();
        client.terminate();
        resolve(res.statusCode);
      });
    });
  }
  return { service, transport, config, logs, connect, send, disconnect, request, rejected, advance: ms => { time += ms; } };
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
  assert.equal(result.headers['cache-control'], 'no-store');
  assert.equal((await f.request('/api/balanzas', { Cookie: 'token=jwt-prueba' })).status, 200);
  f.advance(500);
  await f.send(socket, { trama: '\u000210 000000000000' });
  assert.equal((await f.request('/api/balanzas/BALANZA-01/peso')).data.trama, '\u000210 000000000000');
  f.advance(5000);
  const stale = await f.request('/api/balanzas/BALANZA-01/peso');
  assert.equal(stale.status, 503);
  assert.equal(stale.data.trama, null);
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
