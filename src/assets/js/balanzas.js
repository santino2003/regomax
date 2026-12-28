// Consulta de la vista preliminar de balanzas.
document.addEventListener('DOMContentLoaded', () => {
    const panel = document.getElementById('balanzas-panel');
    if (!panel) return;

    const list = document.getElementById('balanzas-list');
    const message = document.getElementById('balanzas-message');
    const maxAgeMs = Number(panel.dataset.maxAgeMs) || 5000;
    const dateFormat = new Intl.DateTimeFormat('es-AR', {
        dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Argentina/Buenos_Aires'
    });
    let readings = [];
    let nextPoll;
    let controller;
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
    }

    async function poll() {
        if (stopped || document.hidden || controller) return;
        controller = new AbortController();
        const requestStart = performance.now();
        const timeout = setTimeout(() => controller?.abort(), 3000);
        try {
            const response = await fetch('/api/balanzas', {
                credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
                headers: { Accept: 'application/json' }
            });
            if (response.status === 401 || response.status === 403) {
                stopped = true;
                throw new Error('La sesión no permite consultar las balanzas. Volvé a iniciar sesión.');
            }
            if (!response.ok) throw new Error('No se pudo consultar la balanza. Reintentando automáticamente…');
            const data = await response.json();
            if (!Array.isArray(data)) throw new Error('La respuesta de balanzas no es válida. Reintentando…');
            // Usar el reloj del servidor evita depender de la hora configurada en la PC.
            // Date tiene precisión de segundos: sumar uno para vencer siempre de forma conservadora.
            const serverTime = Date.parse(response.headers.get('Date')) + 1000;
            readings = data.map(reading => {
                const oldestTime = Math.min(Date.parse(reading.timestamp), Date.parse(reading.receivedAt));
                const age = Number.isFinite(serverTime) && Number.isFinite(oldestTime)
                    ? Math.max(0, serverTime - oldestTime) : maxAgeMs;
                return { ...reading, expiresAt: requestStart + Math.max(0, maxAgeMs - age) };
            });
            message.textContent = readings.length ? 'Estado de las balanzas autorizadas.' : 'No hay balanzas configuradas.';
            message.className = 'small text-muted mb-3';
            render();
        } catch (error) {
            readings = [];
            list.replaceChildren();
            message.textContent = error.name === 'AbortError'
                ? 'La consulta demoró demasiado. Reintentando automáticamente…' : error.message;
            message.className = 'small text-danger mb-3';
        } finally {
            clearTimeout(timeout);
            controller = null;
            if (!stopped && !document.hidden) nextPoll = setTimeout(poll, 1000);
        }
    }

    // Retirar la trama al vencer, incluso si la siguiente consulta todavía está en curso.
    const expirationTimer = setInterval(() => {
        let changed = false;
        for (const reading of readings) {
            if (reading.fresh && performance.now() >= reading.expiresAt) {
                reading.fresh = false;
                reading.trama = null;
                changed = true;
            }
        }
        if (changed) render();
    }, 250);

    document.addEventListener('visibilitychange', () => {
        clearTimeout(nextPoll);
        readings = [];
        list.replaceChildren();
        message.textContent = 'Consultando balanzas…';
        controller?.abort();
        if (!document.hidden) poll();
    });
    window.addEventListener('pagehide', () => {
        stopped = true;
        clearTimeout(nextPoll);
        clearInterval(expirationTimer);
        controller?.abort();
    });
    poll();
});
