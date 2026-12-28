const { test } = require('node:test');
const assert = require('node:assert/strict');
const { balanzasConfig } = require('../src/config/balanzas');
const { createBalanzaService } = require('../src/services/balanzaService');

function contexto(env = {}) {
  let time = Date.parse('2026-12-26T15:32:04.739Z');
  const config = balanzasConfig({ BALANZAS_IDS: 'BALANZA-01,BALANZA-02', NODE_ENV: 'production', ...env });
  const service = createBalanzaService(config, { now: () => time });
  const client = {};
  const reading = (changes = {}) => ({
    balanzaId: 'BALANZA-01', trama: '\u000210 000980000000',
    timestamp: new Date(time).toISOString(), simulation: false, ...changes
  });
  return { config, service, client, reading, advance: ms => { time += ms; },
    send: (changes = {}, socket = client) => service.receive(Buffer.from(JSON.stringify(reading(changes))), socket) };
}

test('Balanzas: conserva la trama y las fechas sin interpretar kilogramos, y actualiza sólo la última lectura', () => {
  const f = contexto();
  assert.equal(f.send(), null);
  assert.deepEqual(f.service.get('BALANZA-01'), {
    balanzaId: 'BALANZA-01', connected: true, fresh: true,
    trama: '\u000210 000980000000', timestamp: f.reading().timestamp, receivedAt: f.reading().timestamp
  });
  f.advance(500);
  assert.equal(f.send({ trama: '\u000210 000000000000' }), null);
  assert.equal(f.service.get('BALANZA-01').trama, '\u000210 000000000000');
  assert.equal(f.service.list().length, 2);
  assert.equal(f.service.get('desconocida'), null);
});

test('Balanzas: rechaza JSON, campos, fechas normalizadas, simulación e identificadores inválidos', () => {
  const f = contexto();
  for (const text of ['{', 'null', '[]', '5']) assert.ok(f.service.receive(Buffer.from(text), f.client));
  for (const change of [
    { balanzaId: 'OTRA' }, { balanzaId: 1 }, { balanzaId: null },
    { trama: null }, { trama: '' }, { trama: '  ' },
    { simulation: true }, { simulation: 'false' }, { simulation: undefined },
    { timestamp: undefined }, { timestamp: 123 }, { timestamp: 'ayer' },
    { timestamp: '2026-02-30T15:32:04.739Z' }
  ]) assert.ok(f.send(change), JSON.stringify(change));
  assert.equal(f.service.get('BALANZA-01').timestamp, null);
  assert.equal(f.service.get('BALANZA-01').connected, false);
});

test('Balanzas: rechaza mensajes binarios y demasiado grandes', () => {
  const f = contexto();
  assert.ok(f.service.receive(Buffer.from(JSON.stringify(f.reading())), f.client, true));
  assert.ok(f.send({ trama: 'x'.repeat(f.config.maxPayload) }));
  assert.equal(f.service.get('BALANZA-01').fresh, false);
});

test('Balanzas: rechaza lecturas vencidas, futuras, antiguas y duplicadas sin renovar su vigencia', () => {
  const f = contexto();
  const start = f.reading().timestamp;
  assert.ok(f.send({ timestamp: new Date(Date.parse(start) - 5000).toISOString() }));
  assert.ok(f.send({ timestamp: new Date(Date.parse(start) + 2001).toISOString() }));
  assert.equal(f.send(), null);
  f.advance(1000);
  assert.ok(f.send({ timestamp: start, trama: 'duplicada' }));
  assert.ok(f.send({ timestamp: new Date(Date.parse(start) - 1).toISOString(), trama: 'antigua' }));
  assert.equal(f.service.get('BALANZA-01').trama, '\u000210 000980000000');
  assert.equal(f.service.get('BALANZA-01').receivedAt, start);
  f.advance(4000);
  assert.deepEqual({ fresh: f.service.get('BALANZA-01').fresh, trama: f.service.get('BALANZA-01').trama }, { fresh: false, trama: null });
  assert.equal(f.service.get('BALANZA-01').connected, true);
});

test('Balanzas: la antigüedad de origen también limita la vigencia y se puede configurar', () => {
  const f = contexto({ BALANZAS_MAX_AGE_MS: '10000' });
  const source = new Date(Date.parse(f.reading().timestamp) - 9000).toISOString();
  assert.equal(f.send({ timestamp: source }), null);
  f.advance(1000);
  assert.equal(f.service.get('BALANZA-01').fresh, false);
});

test('Balanzas: maneja desconexión, reconexión y múltiples conexiones sin perder el estado de otra', () => {
  const f = contexto();
  f.send();
  assert.ok(f.send({ balanzaId: 'BALANZA-02' }));
  assert.equal(f.service.get('BALANZA-02').connected, false);
  const other = {};
  f.advance(500);
  assert.equal(f.send({}, other), null);
  f.service.disconnect(f.client);
  assert.equal(f.service.get('BALANZA-01').connected, true);
  f.service.disconnect(other);
  assert.equal(f.service.get('BALANZA-01').connected, false);
  f.advance(500);
  assert.equal(f.send({}, {}), null);
  assert.equal(f.service.get('BALANZA-01').connected, true);
});

test('Balanzas: permite simulación fuera de producción y falla sin identificadores autorizados', () => {
  assert.equal(contexto({ NODE_ENV: 'development' }).send({ simulation: true }), null);
  const f = contexto({ BALANZAS_IDS: '' });
  assert.deepEqual(f.service.list(), []);
  assert.ok(f.send());
});

test('Balanzas: valida la configuración sin incluir secretos en los errores', () => {
  for (const name of ['BALANZAS_MAX_AGE_MS', 'BALANZAS_FUTURE_TOLERANCE_MS', 'BALANZAS_MAX_PAYLOAD_BYTES', 'BALANZAS_HEARTBEAT_MS']) {
    for (const value of ['0', '-1', 'abc', '1.5', '']) assert.throws(() => balanzasConfig({ [name]: value }), new RegExp(name));
  }
  assert.throws(() => balanzasConfig({ BALANZAS_IDS: '../balanza' }), /identificador inválido/);
  assert.deepEqual(balanzasConfig({ BALANZAS_IDS: 'BALANZA-01, BALANZA-01' }).ids, ['BALANZA-01']);
});
