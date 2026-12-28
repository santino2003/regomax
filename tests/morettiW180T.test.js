const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMorettiW180T } = require('../src/utils/morettiW180T');

function frame(b = '0', c = ' ', peso = '000980', tara = '000120', a = '1') {
  return `\u0002${a}${b}${c}${peso}${tara}\r\n`;
}

test('Moretti W180-T: extrae los campos de seis dígitos con factor 1 y conserva la tara independiente del peso', () => {
  for (const [digits, kg] of [['000980', 980], ['000960', 960], ['000000', 0], ['999999', 999999]]) {
    assert.deepEqual(parseMorettiW180T(frame('0', ' ', digits)), {
      pesoKg: kg, taraKg: 120, estable: true, negativo: false,
      fueraDeRango: false, tipoPeso: 'bruto', teclaAD: false
    });
  }
  assert.equal(parseMorettiW180T(frame('1')).pesoKg, 980, 'El campo neto ya viene calculado; no restar tara otra vez');
  assert.equal(parseMorettiW180T(frame('0', ' ', '000980', '000120', '7')).pesoKg, 980, 'No inferir otro factor del byte A');
});

const statuses = [
  { b: '0', tipoPeso: 'bruto', negativo: false, fueraDeRango: false, estable: true },
  { b: '1', tipoPeso: 'neto', negativo: false, fueraDeRango: false, estable: true },
  { b: '2', tipoPeso: 'bruto', negativo: true, fueraDeRango: false, estable: true },
  { b: '3', tipoPeso: 'neto', negativo: true, fueraDeRango: false, estable: true },
  { b: '4', tipoPeso: 'bruto', negativo: false, fueraDeRango: true, estable: true },
  { b: '8', tipoPeso: 'bruto', negativo: false, fueraDeRango: false, estable: false },
  { b: '<', tipoPeso: 'bruto', negativo: false, fueraDeRango: true, estable: false },
  { b: '?', tipoPeso: 'neto', negativo: true, fueraDeRango: true, estable: false }
];
for (const { b, ...expected } of statuses) {
  test(`Moretti W180-T: interpreta las máscaras combinadas de B=0x${b.charCodeAt(0).toString(16)}`, () => {
    const result = parseMorettiW180T(frame(b));
    assert.deepEqual(result, { ...expected, pesoKg: expected.negativo ? -980 : 980, taraKg: 120, teclaAD: false });
  });
}

test('Moretti W180-T: utiliza bits de B y C independientemente de los demás bits del byte', () => {
  assert.deepEqual(parseMorettiW180T(frame('O', 'H')), {
    pesoKg: -980, taraKg: 120, estable: false, negativo: true,
    fueraDeRango: true, tipoPeso: 'neto', teclaAD: true
  }); // B=0x4F, C=0x48: no son los caracteres habituales de los ejemplos.
  assert.equal(parseMorettiW180T(frame('0', '(')).teclaAD, true);
  assert.equal(parseMorettiW180T(frame('0', '!')).teclaAD, false);
  assert.equal(parseMorettiW180T(frame('0', '(')).estable, true, 'AD no modifica el estado de equilibrio');
});

test('Moretti W180-T: acepta CR/LF opcional sin recortar el byte C ni modificar la trama recibida', () => {
  const full = frame();
  assert.deepEqual(parseMorettiW180T(full), parseMorettiW180T(full.slice(0, -2)));
  assert.equal(full, '\u000210 000980000120\r\n');
});

test('Moretti W180-T: mantiene la indicación de negativo sin generar un valor numérico -0', () => {
  const result = parseMorettiW180T(frame('2', ' ', '000000', '000000'));
  assert.equal(result.pesoKg, 0);
  assert.equal(Object.is(result.pesoKg, -0), false);
  assert.equal(result.negativo, true);
});

test('Moretti W180-T: rechaza tramas incompletas, concatenadas, sin STX o con campos no numéricos', () => {
  for (const invalid of [
    null, undefined, 980, {}, Buffer.from(frame()), '', frame().slice(1), frame().slice(0, -3),
    frame().slice(0, -1), frame().slice(0, -2) + '\n', frame() + frame(), frame() + ' ',
    frame('0', ' ', '00980'), frame('0', ' ', '0009800'),
    frame('0', ' ', '-00980'), frame('0', ' ', '000.98'), frame('0', ' ', '   980'),
    frame('0', ' ', '000980', '00x120'), frame('0', ' ', '000980', '00012'),
    frame('é'), frame('0', 'é'), frame('0', ' ', '000980', '000120', 'é')
  ]) assert.throws(() => parseMorettiW180T(invalid), /Trama Moretti W180-T inválida/);
});
