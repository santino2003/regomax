document.addEventListener('DOMContentLoaded', () => {
    const panel = document.getElementById('balanza-tickets');
    if (!panel) return;
    const list = document.getElementById('ticket-list');
    const balanceSelect = document.getElementById('ticket-balanza');
    const stateSelect = document.getElementById('ticket-estado');
    const message = document.getElementById('ticket-message');
    const result = document.getElementById('ticket-result');
    const pageLabel = document.getElementById('ticket-page');
    const previous = document.getElementById('ticket-prev');
    const next = document.getElementById('ticket-next');
    const weights = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 });
    const dates = new Intl.DateTimeFormat('es-AR', {
        dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Argentina/Buenos_Aires'
    });
    let readings = [];
    let page = 1;
    let pages = 1;
    let busy = false;
    let loading;
    let requestId = 0;

    function node(tag, className, text) {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = text;
        return element;
    }
    function date(value) {
        const time = Date.parse(value);
        return Number.isFinite(time) ? dates.format(time) : '—';
    }
    function kg(value) { return value === null || value === undefined ? 'Pendiente' : `${weights.format(Number(value))} kg`; }
    function selectedReading() {
        return readings.find(reading => reading.balanzaId === balanceSelect.value && reading.puedeConfirmar
            && reading.fresh && performance.now() < reading.expiresAt);
    }
    function updateButtons() {
        const reading = selectedReading();
        for (const button of list.querySelectorAll('[data-pesar]')) {
            button.disabled = busy || !reading;
            button.textContent = `Confirmar ${button.dataset.etapa === 'INICIAL' ? 'pesaje inicial' : 'pesaje final'}${reading ? ` · ${kg(reading.pesoKg)} ${reading.tipoPeso}` : ''}`;
        }
        balanceSelect.disabled = busy || !readings.length;
    }
    function updateReadings(data) {
        readings = data;
        const selected = balanceSelect.value;
        const options = readings.map(reading => {
            const option = node('option', '', `${reading.balanzaId} · ${kg(reading.pesoKg)}${reading.tipoPeso ? ` ${reading.tipoPeso}` : ''}${reading.puedeConfirmar ? '' : ' · no apta'}`);
            option.value = reading.balanzaId;
            return option;
        });
        balanceSelect.replaceChildren(...options);
        if (readings.some(reading => reading.balanzaId === selected)) balanceSelect.value = selected;
        if (!options.length) balanceSelect.append(node('option', '', 'Sin conexión a balanza'));
        updateButtons();
    }

    function render(tickets) {
        const labels = { PENDIENTE_INICIAL: 'Pendiente inicial', PENDIENTE_FINAL: 'Pendiente final',
            COMPLETADO: 'Completado', EGRESADO_INCOMPLETO: 'Egresado sin completar' };
        list.replaceChildren(...tickets.map(ticket => {
            const column = node('div', 'col-12 col-xl-6', '');
            const card = node('article', 'balanza-ticket', '');
            const header = node('div', 'd-flex flex-wrap justify-content-between gap-2 mb-2', '');
            header.append(node('h3', 'h5 mb-0', `Ticket #${ticket.id} · ${ticket.patente || 'Sin patente'}`),
                node('span', `badge ${ticket.estado === 'COMPLETADO' ? 'bg-success' : 'bg-warning text-dark'}`, labels[ticket.estado]));
            card.append(header, node('p', 'mb-1', ticket.empresa || 'Sin empresa'),
                node('p', 'small text-muted mb-1', `${ticket.nombre} ${ticket.apellido} · ${ticket.motivo}`),
                node('p', 'small text-muted mb-3', `Ingreso: ${date(ticket.fecha_movimiento)}`));
            for (const etapa of ['inicial', 'final']) {
                card.append(node('p', 'mb-1 fw-semibold', `Peso bruto ${etapa}: ${kg(ticket[`peso_bruto_${etapa}_kg`])}`));
                if (ticket[`fecha_${etapa}`]) {
                    card.append(node('p', 'small text-muted mb-2',
                        `${date(ticket[`fecha_${etapa}`])} · ${ticket[`responsable_${etapa}`]} · ${ticket[`balanza_${etapa}`]}`));
                }
            }
            if (ticket.diferencia_kg !== null) card.append(node('p', 'fw-bold text-primary mt-2', `Diferencia entre pesajes: ${kg(ticket.diferencia_kg)}`));
            const footer = node('div', 'd-flex flex-wrap gap-2 mt-3', '');
            if (panel.dataset.puedeVerIngresos === 'true') {
                const link = node('a', 'btn btn-sm btn-outline-secondary', 'Ver ingreso');
                link.href = `/ingresos/${encodeURIComponent(ticket.id)}/detalle`;
                footer.append(link);
            }
            if (['PENDIENTE_INICIAL', 'PENDIENTE_FINAL'].includes(ticket.estado)) {
                const button = node('button', 'btn btn-sm btn-primary', 'Confirmar pesaje');
                button.type = 'button';
                button.dataset.pesar = String(ticket.id);
                button.dataset.etapa = ticket.estado === 'PENDIENTE_INICIAL' ? 'INICIAL' : 'FINAL';
                footer.append(button);
            }
            card.append(footer);
            column.append(card);
            return column;
        }));
        updateButtons();
    }

    async function refresh() {
        const id = ++requestId;
        loading?.abort();
        const controller = new AbortController();
        loading = controller;
        try {
            const response = await fetch(`/api/balanzas/tickets?${new URLSearchParams({ estado: stateSelect.value, page })}`, {
                credentials: 'same-origin', cache: 'no-store', signal: controller.signal
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || data.message || 'No se pudieron cargar los tickets.');
            if (id !== requestId) return;
            page = data.pagina;
            pages = data.paginas;
            render(data.tickets);
            message.textContent = data.total ? `${data.total} ticket(s)` : 'No hay tickets para este estado.';
            message.className = 'small text-muted';
            pageLabel.textContent = `Página ${page} de ${pages}`;
            previous.disabled = page <= 1;
            next.disabled = page >= pages;
        } catch (error) {
            if (error.name === 'AbortError' || id !== requestId) return;
            list.replaceChildren();
            previous.disabled = true;
            next.disabled = true;
            message.textContent = error.message;
            message.className = 'small text-danger';
        }
    }

    list.addEventListener('click', async event => {
        const button = event.target.closest('[data-pesar]');
        const reading = selectedReading();
        if (!button || busy || !reading) return;
        const ticketId = button.dataset.pesar;
        const etapa = button.dataset.etapa;
        busy = true;
        updateButtons();
        result.textContent = 'Guardando pesaje…';
        result.className = 'small text-muted';
        try {
            // El servidor vuelve a consultar la balanza. No se envía un peso editable desde el navegador.
            const response = await fetch(`/api/balanzas/tickets/${encodeURIComponent(ticketId)}/pesajes`, {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ etapa, balanzaId: reading.balanzaId, timestamp: reading.timestamp })
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || data.message || 'No se pudo guardar el pesaje.');
            result.textContent = `Ticket #${ticketId}: pesaje ${etapa.toLowerCase()} confirmado · ${kg(data.pesaje.pesoKg)} ${data.pesaje.tipoPeso}.`;
            result.className = 'small text-success';
        } catch (error) {
            result.textContent = error.message;
            result.className = 'small text-danger';
        } finally {
            busy = false;
            await refresh();
            updateButtons();
        }
    });
    balanceSelect.addEventListener('change', updateButtons);
    stateSelect.addEventListener('change', () => { page = 1; refresh(); });
    previous.addEventListener('click', () => { if (page > 1) { page--; refresh(); } });
    next.addEventListener('click', () => { if (page < pages) { page++; refresh(); } });
    document.addEventListener('balanzas:lecturas', event => updateReadings(event.detail));
    document.addEventListener('balanzas:tickets-changed', refresh);
    window.addEventListener('pagehide', () => loading?.abort());
    refresh(); // Carga inicial; las siguientes actualizaciones llegan por evento, sin polling.
});
