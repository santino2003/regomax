function positiveInteger(env, name, fallback) {
  if (env[name] === undefined) return fallback;
  const value = Number(env[name]);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} debe ser un entero positivo`);
  }
  return value;
}

function balanzasConfig(env = process.env) {
  const ids = [...new Set((env.BALANZAS_IDS || '').split(',').map(id => id.trim()).filter(Boolean))];
  if (ids.some(id => !/^[A-Za-z0-9_-]{1,64}$/.test(id))) {
    throw new Error('BALANZAS_IDS contiene un identificador inválido');
  }
  return {
    ids,
    token: env.REGOMAX_TOKEN || '',
    production: env.NODE_ENV === 'production',
    maxAgeMs: positiveInteger(env, 'BALANZAS_MAX_AGE_MS', 5000),
    futureToleranceMs: positiveInteger(env, 'BALANZAS_FUTURE_TOLERANCE_MS', 2000),
    maxPayload: positiveInteger(env, 'BALANZAS_MAX_PAYLOAD_BYTES', 4096),
    heartbeatMs: positiveInteger(env, 'BALANZAS_HEARTBEAT_MS', 30000)
  };
}

module.exports = { balanzasConfig };
