const { parseMorettiW180T } = require('../utils/morettiW180T');

// Una entrada por balanza autorizada; sin historial ni acceso a MySQL.
function createBalanzaService(config, { now = Date.now } = {}) {
  const balanzas = new Map(config.ids.map(id => [id, { clients: new Set(), reading: null }]));

  function receive(data, client, isBinary = false) {
    if (isBinary) return 'Se requiere un mensaje de texto JSON';
    if (Buffer.byteLength(data) > config.maxPayload) return 'Mensaje demasiado grande';
    let message;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return 'JSON inválido';
    }
    if (!message || typeof message !== 'object' || Array.isArray(message)) return 'Mensaje inválido';
    const { balanzaId, trama, timestamp, simulation } = message;
    const state = balanzas.get(balanzaId);
    if (!state) return 'Balanza no autorizada';
    if (client.balanzaId && client.balanzaId !== balanzaId) return 'La conexión ya pertenece a otra balanza';
    if (typeof trama !== 'string' || !trama.trim() || Buffer.byteLength(trama) > config.maxPayload) {
      return 'Trama inválida';
    }
    if (typeof simulation !== 'boolean' || (config.production && simulation)) return 'Simulación no permitida';
    // ISO UTC del contrato: rechazar fechas normalizadas por Date.parse (p. ej. 30 de febrero).
    if (typeof timestamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(timestamp)) {
      return 'Timestamp inválido';
    }
    const sourceTime = Date.parse(timestamp);
    if (!Number.isFinite(sourceTime) || new Date(sourceTime).toISOString() !== timestamp.replace(/Z$/, timestamp.includes('.') ? 'Z' : '.000Z')) {
      return 'Timestamp inválido';
    }
    const receivedTime = now();
    if (receivedTime - sourceTime >= config.maxAgeMs) return 'Lectura vencida';
    if (sourceTime - receivedTime > config.futureToleranceMs) return 'Lectura excesivamente futura';
    if (state.reading && sourceTime <= state.reading.sourceTime) return 'Lectura antigua o duplicada';

    let parsed;
    try {
      parsed = parseMorettiW180T(trama);
    } catch {
      return 'Trama Moretti W180-T inválida';
    }

    client.balanzaId = balanzaId;
    state.clients.add(client);
    state.reading = { trama, timestamp, sourceTime, receivedTime, parsed };
    return null;
  }

  function disconnect(client) {
    const state = balanzas.get(client.balanzaId);
    return state ? state.clients.delete(client) : false;
  }

  function get(id) {
    const state = balanzas.get(id);
    if (!state) return null;
    const reading = state.reading;
    const time = now();
    const fresh = !!reading && time - reading.receivedTime < config.maxAgeMs && time - reading.sourceTime < config.maxAgeMs;
    return {
      balanzaId: id,
      connected: state.clients.size > 0,
      fresh,
      pesoKg: fresh ? reading.parsed.pesoKg : null,
      taraKg: fresh ? reading.parsed.taraKg : null,
      estable: fresh ? reading.parsed.estable : null,
      negativo: fresh ? reading.parsed.negativo : null,
      fueraDeRango: fresh ? reading.parsed.fueraDeRango : null,
      tipoPeso: fresh ? reading.parsed.tipoPeso : null,
      teclaAD: fresh ? reading.parsed.teclaAD : null,
      puedeConfirmar: fresh && state.clients.size > 0 && reading.parsed.estable && !reading.parsed.fueraDeRango,
      // Las respuestas vencidas sólo incluyen estado y fechas, nunca la trama vieja.
      trama: fresh ? reading.trama : null,
      timestamp: reading ? reading.timestamp : null,
      receivedAt: reading ? new Date(reading.receivedTime).toISOString() : null
    };
  }

  // Volver a validar en el servidor en el momento de confirmar; nunca confiar en un flag del navegador.
  // Disponible para el flujo de pesajes cuando se incorpore; este MVP no persiste ni confirma registros.
  function requireConfirmableReading(id) {
    const reading = get(id);
    let message;
    if (!reading) message = 'Balanza no encontrada';
    else if (!reading.fresh) message = 'No se puede confirmar: lectura ausente o vencida';
    else if (!reading.connected) message = 'No se puede confirmar: balanza desconectada';
    else if (reading.fueraDeRango) message = 'No se puede confirmar: peso fuera de rango';
    else if (!reading.estable) message = 'No se puede confirmar: peso fuera de equilibrio';
    if (message) throw Object.assign(new Error(message), { statusCode: reading ? 409 : 404 });
    return reading;
  }

  return { receive, disconnect, get, requireConfirmableReading, list: () => config.ids.map(get) };
}

module.exports = { createBalanzaService };
