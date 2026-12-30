const { timingSafeEqual } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');
const { authenticateBalanzaViewer } = require('../middleware/balanzaWebSocketAuth');
const { PERMISSIONS } = require('../config/permissionsConfig');

function attachBalanzaWebSocket(server, service, config, {
  logger = console, authenticateViewer = authenticateBalanzaViewer, origins = [], now = Date.now, ticketEvents = null
} = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxPayload, perMessageDeflate: false });
  const viewers = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false });
  const expiryTimers = new Map();
  let lastInvalidLog = -Infinity;
  function warnLimited(reason) {
    const time = Date.now();
    if (time - lastInvalidLog < 30000) return;
    lastInvalidLog = time;
    // Motivos internos solamente: no registrar headers, payloads ni errores que contengan datos recibidos.
    logger.warn(`[Balanzas] ${reason}`);
  }

  function disconnect(ws) {
    if (service.disconnect(ws)) {
      logger.info(`[Balanzas] Balanza desconectada: ${ws.balanzaId}`);
      broadcast();
    }
  }

  function sessionExpired(ws) {
    if (ws.userExpiresAt && now() >= ws.userExpiresAt) {
      ws.close(1008, 'Sesión vencida');
      return true;
    }
    return false;
  }

  function sendSnapshot(ws, payload) {
    if (ws.readyState !== WebSocket.OPEN || sessionExpired(ws)) return;
    // Un navegador lento debe reconectarse, sin acumular lecturas en una cola.
    if (ws.bufferedAmount > 65536) return ws.terminate();
    ws.send(payload);
  }

  function snapshot() {
    return JSON.stringify({ type: 'balanzas', serverTime: now(), maxAgeMs: config.maxAgeMs, balanzas: service.list() });
  }

  function broadcast() {
    if (!viewers.clients.size) return;
    const payload = snapshot();
    for (const ws of viewers.clients) sendSnapshot(ws, payload);
  }

  function scheduleExpiry(id) {
    clearTimeout(expiryTimers.get(id));
    const reading = service.get(id);
    if (!reading?.fresh) {
      expiryTimers.delete(id);
      return;
    }
    const expiresAt = Math.min(Date.parse(reading.timestamp), Date.parse(reading.receivedAt)) + config.maxAgeMs;
    const timer = setTimeout(() => {
      expiryTimers.delete(id);
      if (service.get(id)?.fresh) return scheduleExpiry(id);
      broadcast();
    }, Math.min(2147483647, Math.max(1, expiresAt - now())));
    timer.unref();
    expiryTimers.set(id, timer);
  }

  async function upgrade(req, socket, head) {
    const onError = () => warnLimited('Error de comunicación durante el handshake');
    socket.on('error', onError);
    if (req.url === '/api/balanzas/live') {
      const origin = req.headers.origin;
      const host = req.headers.host;
      if (!origin || !(origin === `https://${host}` || origin === `http://${host}` || origins.includes(origin))) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      let user;
      try {
        user = await authenticateViewer(req);
      } catch {
        user = null;
      }
      if (!user?.username) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      if (user.role !== 'admin' && user.permissions?.[PERMISSIONS.BALANZAS.OPERATE] !== true) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
        return;
      }
      if (socket.destroyed) return;
      viewers.handleUpgrade(req, socket, head, ws => {
        socket.removeListener('error', onError);
        ws.userExpiresAt = user.exp ? user.exp * 1000 : null;
        ws.canSeeTickets = true;
        viewers.emit('connection', ws);
      });
      return;
    }
    if (req.url !== '/api/balanzas') {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    const expected = config.token.trim() ? Buffer.from(`Bearer ${config.token}`) : null;
    const actual = Buffer.from(req.headers.authorization || '');
    if (!expected || expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      socket.removeListener('error', onError);
      wss.emit('connection', ws);
    });
  }
  server.on('upgrade', upgrade);

  wss.on('connection', ws => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('message', (data, isBinary) => {
      const previousId = ws.balanzaId;
      const error = service.receive(data, ws, isBinary);
      if (error) return warnLimited(error);
      if (!previousId) logger.info(`[Balanzas] Balanza conectada: ${ws.balanzaId}`);
      broadcast();
      scheduleExpiry(ws.balanzaId);
    });
    ws.on('error', () => warnLimited('Error de comunicación WebSocket'));
    ws.on('close', () => disconnect(ws));
  });
  wss.on('error', () => warnLimited('Error del servidor WebSocket'));

  viewers.on('connection', ws => {
    ws.alive = true;
    ws.on('pong', () => { ws.alive = true; });
    ws.on('error', () => warnLimited('Error de comunicación con la vista de balanzas'));
    ws.on('message', () => ws.close(1008, 'Conexión de sólo lectura'));
    sendSnapshot(ws, snapshot());
    if (ws.canSeeTickets) sendSnapshot(ws, JSON.stringify({ type: 'tickets_changed' }));
  });
  viewers.on('error', () => warnLimited('Error del WebSocket de la vista de balanzas'));

  function ticketsChanged() {
    const message = JSON.stringify({ type: 'tickets_changed' });
    for (const ws of viewers.clients) if (ws.canSeeTickets) sendSnapshot(ws, message);
  }
  ticketEvents?.on('changed', ticketsChanged);

  const heartbeat = setInterval(() => {
    for (const ws of [...wss.clients, ...viewers.clients]) {
      if (sessionExpired(ws)) continue;
      if (!ws.alive) {
        disconnect(ws);
        ws.terminate();
        continue;
      }
      ws.alive = false;
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
  }, config.heartbeatMs);
  heartbeat.unref();

  function close() {
    clearInterval(heartbeat);
    ticketEvents?.removeListener('changed', ticketsChanged);
    for (const timer of expiryTimers.values()) clearTimeout(timer);
    expiryTimers.clear();
    server.removeListener('upgrade', upgrade);
    server.removeListener('close', close);
    for (const ws of wss.clients) {
      disconnect(ws);
      ws.terminate();
    }
    wss.close();
    for (const ws of viewers.clients) ws.terminate();
    viewers.close();
  }
  server.once('close', close);
  return { wss, viewers, close };
}

module.exports = { attachBalanzaWebSocket };
