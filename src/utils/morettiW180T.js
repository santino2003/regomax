const FACTOR_KG = 1; // Validado físicamente con 980 y 960 kg; no inferir decimales del byte A.
const STATUS_B = Object.freeze({ NETO: 0x01, NEGATIVO: 0x02, FUERA_DE_RANGO: 0x04, FUERA_DE_EQUILIBRIO: 0x08 });
const STATUS_C = Object.freeze({ TECLA_AD: 0x08 });

function parseMorettiW180T(trama) {
  // El agente existente puede retirar CR/LF al separar las líneas del puerto serie.
  // Admitir el cuerpo exacto o la trama completa; nunca trim(), porque C puede ser un espacio.
  if (typeof trama !== 'string') throw new Error('Trama Moretti W180-T inválida');
  const frame = trama.endsWith('\r\n') ? trama.slice(0, -2) : trama;
  if (frame.length !== 16 || frame.charCodeAt(0) !== 0x02
      || !/^[\x00-\x7f]{3}$/.test(frame.slice(1, 4))
      || !/^\d{6}$/.test(frame.slice(4, 10)) || !/^\d{6}$/.test(frame.slice(10, 16))) {
    throw new Error('Trama Moretti W180-T inválida');
  }

  const statusB = frame.charCodeAt(2);
  const statusC = frame.charCodeAt(3);
  const negativo = (statusB & STATUS_B.NEGATIVO) !== 0;
  const magnitudeKg = Number(frame.slice(4, 10)) * FACTOR_KG;
  return {
    pesoKg: negativo && magnitudeKg !== 0 ? -magnitudeKg : magnitudeKg,
    taraKg: Number(frame.slice(10, 16)) * FACTOR_KG,
    estable: (statusB & STATUS_B.FUERA_DE_EQUILIBRIO) === 0,
    negativo,
    fueraDeRango: (statusB & STATUS_B.FUERA_DE_RANGO) !== 0,
    tipoPeso: (statusB & STATUS_B.NETO) !== 0 ? 'neto' : 'bruto',
    teclaAD: (statusC & STATUS_C.TECLA_AD) !== 0
  };
}

module.exports = { parseMorettiW180T };
