// Recepción de lecturas por WebSocket usando la cookie de sesión del usuario.
document.addEventListener('DOMContentLoaded', () => {
    const panel = document.getElementById('balanzas-panel');
    if (!panel) return;

    const list = document.getElementById('balanzas-list');
    const message = document.getElementById('balanzas-message');
    const dateFormat = new Intl.DateTimeFormat('es-AR', {
        dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Argentina/Buenos_Aires'
    });
    const weightFormat = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
    let readings = [];
    let socket;
    let reconnectTimer;
    let handshakeTimer;
    let reconnectDelay = 1000;
    let stopped = false;

    function element(tag, className, text) {
        const node = document.createElement(tag);
        node.className = className;
        node.textContent = text;
        return node;
    }

    function formatDate(value) {
        const time = Date.parse(value);
        return Number.isFinite(time) ? dateFormat.format(time) : 'Sin lecturas';
    }

    function render() {
        const cards = readings.map(reading => {
            const fresh = reading.fresh && performance.now() < reading.expiresAt;
            const column = element('div', 'col-12 col-md-6 col-xl-4', '');
            const card = element('article', 'balanza-card', '');
            const heading = element('div', 'd-flex flex-wrap justify-content-between align-items-center gap-2', '');
            heading.append(
                element('h5', 'mb-0', reading.balanzaId),
                element('span', `badge ${reading.connected ? 'bg-success' : 'bg-secondary'}`, reading.connected ? 'Conectada' : 'Desconectada')
            );
            const status = fresh
                ? (reading.connected ? 'Lectura reciente' : 'Última lectura reciente · conexión cerrada')
                : (reading.timestamp ? 'Sin datos recientes' : 'Esperando primera lectura');
            card.append(heading, element('p', `small mt-2 mb-0 ${fresh ? 'text-success' : 'text-muted'}`, status));
            card.append(element('div', 'balanza-peso', fresh && Number.isFinite(reading.pesoKg)
                ? `${weightFormat.format(reading.pesoKg)} kg` : 'Sin peso vigente'));
            if (fresh) {
                card.append(element('p', 'small mb-2', `Peso ${reading.tipoPeso} · Tara: ${weightFormat.format(reading.taraKg)} kg`));
                const flags = element('div', 'd-flex flex-wrap gap-2 mb-2', '');
                flags.append(element('span', `badge ${reading.estable ? 'bg-success' : 'bg-warning text-dark'}`,
                    reading.estable ? 'Estable' : 'Fuera de equilibrio'));
                if (reading.fueraDeRango) flags.append(element('span', 'badge bg-danger', 'Fuera de rango'));
                if (reading.negativo) flags.append(element('span', 'badge bg-secondary', 'Negativo'));
                if (reading.teclaAD) flags.append(element('span', 'badge bg-info text-dark', 'Tecla AD'));
                card.append(flags);
            }
            const canConfirm = fresh && reading.puedeConfirmar === true;
            const blockedReason = !fresh ? 'lectura ausente o vencida'
                : !reading.connected ? 'balanza desconectada'
                : reading.fueraDeRango ? 'peso fuera de rango'
                : !reading.estable ? 'peso fuera de equilibrio' : 'lectura no habilitada';
            card.append(element('p', `small mb-2 ${canConfirm ? 'text-success' : 'text-danger'}`,
                canConfirm ? 'Lectura apta para confirmar' : `No se puede confirmar: ${blockedReason}`));
            // textContent evita interpretar la trama como HTML; JSON hace visible el STX como \u0002.
            card.append(element('code', 'balanza-trama', fresh && typeof reading.trama === 'string'
                ? JSON.stringify(reading.trama).slice(1, -1)
                : 'Sin lectura vigente'));
            card.append(
                element('div', 'balanza-times', `Origen: ${formatDate(reading.timestamp)}`),
                element('div', 'balanza-times', `Recepción: ${formatDate(reading.receivedAt)}`)
            );
            column.append(card);
            return column;
        });
        list.replaceChildren(...cards);
        document.dispatchEvent(new CustomEvent('balanzas:lecturas', { detail: readings }));
    }

    function clearReadings(text) {
        readings = [];
        list.replaceChildren();
        document.dispatchEvent(new CustomEvent('balanzas:lecturas', { detail: [] }));
        message.textContent = text;
        message.className = 'small text-muted mb-3';
    }

    function connect() {
        if (stopped || document.hidden || socket) return;
        clearTimeout(reconnectTimer);
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const activeSocket = new WebSocket(`${protocol}//${window.location.host}/api/balanzas/live`);
        socket = activeSocket;
        handshakeTimer = setTimeout(() => activeSocket.close(), 10000);

        activeSocket.addEventListener('message', event => {
            if (socket !== activeSocket) return;
            try {
                const data = JSON.parse(event.data);
                if (data.type === 'tickets_changed') {
                    document.dispatchEvent(new Event('balanzas:tickets-changed'));
                    return;
                }
                if (data.type !== 'balanzas' || !Array.isArray(data.balanzas)
                    || !Number.isFinite(data.serverTime) || !Number.isFinite(data.maxAgeMs) || data.maxAgeMs <= 0) {
                    throw new Error('Mensaje inválido');
                }
                clearTimeout(handshakeTimer);
                reconnectDelay = 1000;
                // El servidor envía su hora para no depender del reloj de la PC.
                const receivedTime = performance.now();
                readings = data.balanzas.map(reading => {
                    const oldestTime = Math.min(Date.parse(reading.timestamp), Date.parse(reading.receivedAt));
                    const age = Number.isFinite(oldestTime) ? Math.max(0, data.serverTime - oldestTime) : data.maxAgeMs;
                    return { ...reading, expiresAt: receivedTime + Math.max(0, data.maxAgeMs - age) };
                });
                message.textContent = readings.length ? 'Conectado · recibiendo actualizaciones en tiempo real.' : 'No hay balanzas configuradas.';
                message.className = 'small text-muted mb-3';
                render();
            } catch {
                clearReadings('No se pudieron recibir las lecturas. Reconectando…');
                activeSocket.close();
            }
        });
        activeSocket.addEventListener('error', () => {
            if (socket === activeSocket) clearReadings('No se pudo conectar. Verificá la conexión y tu sesión.');
        });
        activeSocket.addEventListener('close', event => {
            if (socket !== activeSocket) return;
            clearTimeout(handshakeTimer);
            socket = null;
            if (event.code === 1008) stopped = true;
            clearReadings(stopped
                ? 'La sesión venció. Volvé a iniciar sesión.'
                : 'Conexión interrumpida. Reconectando automáticamente…');
            if (!stopped && !document.hidden) {
                reconnectTimer = setTimeout(connect, reconnectDelay);
                reconnectDelay = Math.min(reconnectDelay * 2, 30000);
            }
        });
    }

    // Reloj local de vencimiento; no hace consultas HTTP ni envía lecturas.
    const expirationTimer = setInterval(() => {
        let changed = false;
        for (const reading of readings) {
            if (reading.fresh && performance.now() >= reading.expiresAt) {
                reading.fresh = false;
                reading.trama = null;
                reading.pesoKg = null;
                reading.taraKg = null;
                reading.puedeConfirmar = false;
                changed = true;
            }
        }
        if (changed) render();
    }, 250);

    document.addEventListener('visibilitychange', () => {
        clearTimeout(reconnectTimer);
        clearTimeout(handshakeTimer);
        const previous = socket;
        socket = null;
        previous?.close();
        clearReadings('Conectando con las balanzas…');
        if (!document.hidden) connect();
    });
    window.addEventListener('pagehide', () => {
        stopped = true;
        clearTimeout(reconnectTimer);
        clearTimeout(handshakeTimer);
        clearInterval(expirationTimer);
        socket?.close();
    });
    connect();
});
