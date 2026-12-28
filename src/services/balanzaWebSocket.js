const { timingSafeEqual } = require('node:crypto');
const { WebSocketServer, WebSocket } = require('ws');

function attachBalanzaWebSocket(server, service, config, { logger = console } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxPayload, perMessageDeflate: false });
  let lastInvalidLog = -Infinity;
  function warnLimited(reason) {
    const time = Date.now();
    if (time - lastInvalidLog < 30000) return;
    lastInvalidLog = time;
    // Motivos internos solamente: no registrar headers, payloads ni errores que contengan datos recibidos.
    logger.warn(`[Balanzas] ${reason}`);
  }

  function disconnect(ws) {
    if (service.disconnect(ws)) logger.info(`[Balanzas] Balanza desconectada: ${ws.balanzaId}`);
  }

  function upgrade(req, socket, head) {
    const onError = () => warnLimited('Error de comunicación durante el handshake');
    socket.on('error', onError);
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
    });
    ws.on('error', () => warnLimited('Error de comunicación WebSocket'));
    ws.on('close', () => disconnect(ws));
  });
  wss.on('error', () => warnLimited('Error del servidor WebSocket'));

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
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
    server.removeListener('upgrade', upgrade);
    server.removeListener('close', close);
    for (const ws of wss.clients) {
      disconnect(ws);
      ws.terminate();
    }
    wss.close();
  }
  server.once('close', close);
  return { wss, close };
}

module.exports = { attachBalanzaWebSocket };
