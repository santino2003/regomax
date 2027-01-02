document.addEventListener('DOMContentLoaded', () => {
    const panel = document.getElementById('balanza-tickets');
    if (!panel) return;
    const list = document.getElementById('ticket-list');
    const filterForm = document.getElementById('ticket-filtros');
    const plateInput = document.getElementById('ticket-patente');
    const companyInput = document.getElementById('ticket-empresa');
    const clearFilters = document.getElementById('ticket-limpiar');
    const stateSelect = document.getElementById('ticket-estado');
    const message = document.getElementById('ticket-message');
    const result = document.getElementById('ticket-result');
    const pageLabel = document.getElementById('ticket-page');
    const pagination = document.getElementById('ticket-pagination');
    const paginationNav = document.getElementById('ticket-pagination-nav');
    const limitSelect = document.getElementById('ticket-limit');
    const weights = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 3 });
    const dates = new Intl.DateTimeFormat('es-AR', {
        dateStyle: 'short', timeStyle: 'medium', timeZone: 'America/Argentina/Buenos_Aires'
    });
    let readings = [];
    let page = 1;
    let pages = 1;
    let limit = 25;
    let filters = { patente: '', empresa: '' };
    let busy = false;
    let loading;
    let requestId = 0;

    function readLocation() {
        const query = new URLSearchParams(window.location.search);
        const number = Number(query.get('page'));
        page = Number.isSafeInteger(number) && number > 0 ? number : 1;
        const size = Number(query.get('limit'));
        limit = [10, 25, 50, 100].includes(size) ? size : 25;
        limitSelect.value = String(limit);
        const state = query.get('estado');
        stateSelect.value = ['pendientes', 'completados', 'todos'].includes(state) ? state : 'pendientes';
        filters = { patente: (query.get('patente') || '').trim().toUpperCase(), empresa: (query.get('empresa') || '').trim() };
        plateInput.value = filters.patente;
        companyInput.value = filters.empresa;
    }
    function pageUrl(number = page) {
        const url = new URL(window.location.href);
        url.searchParams.set('page', String(number));
        url.searchParams.set('limit', String(limit));
        url.searchParams.set('estado', stateSelect.value);
        for (const [key, value] of Object.entries(filters)) {
            if (value) url.searchParams.set(key, value);
            else url.searchParams.delete(key);
        }
        return url.pathname + url.search + url.hash;
    }
    function navigate() {
        window.history.pushState({}, '', pageUrl());
        refresh();
    }
    function applyFilters() {
        filters = { patente: plateInput.value.trim().toUpperCase(), empresa: companyInput.value.trim() };
        plateInput.value = filters.patente;
        companyInput.value = filters.empresa;
        page = 1;
        navigate();
    }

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
    function currentReading() {
        const reading = readings.length === 1 ? readings[0] : null;
        return reading?.puedeConfirmar && reading.fresh && performance.now() < reading.expiresAt ? reading : null;
    }
    function updateButtons() {
        const reading = currentReading();
        for (const button of list.querySelectorAll('[data-pesar]')) {
            button.disabled = busy || !reading;
            button.textContent = 'Pesar';
            button.title = `Pesaje ${button.dataset.etapa === 'INICIAL' ? 'entrada' : 'salida'}${reading ? ` · ${kg(reading.pesoKg)} ${reading.tipoPeso}` : ''}`;
            button.setAttribute('aria-label', `Pesar ${button.dataset.patente}: ${button.title}`);
        }
    }
    function updateReadings(data) {
        readings = data;
        updateButtons();
    }

    function render(tickets) {
        const labels = { PENDIENTE_INICIAL: 'Pesaje entrada', PENDIENTE_FINAL: 'Pesaje salida',
            COMPLETADO: 'Completado', EGRESADO_INCOMPLETO: 'Egresado sin completar' };
        list.replaceChildren(...tickets.map(ticket => {
            const row = node('tr', '', '');
            const vehicle = node('th', 'ticket-vehicle fw-normal', '');
            vehicle.scope = 'row';
            vehicle.append(node('div', 'fw-semibold', ticket.empresa || 'Sin empresa'),
                node('div', 'small', `${ticket.nombre} ${ticket.apellido}`),
                node('div', 'small text-muted', ticket.motivo),
                node('div', 'small text-muted', date(ticket.fecha_movimiento)));
            row.append(vehicle, node('td', 'ticket-patente', ticket.patente || 'Sin patente'));
            for (const etapa of ['inicial', 'final']) {
                const weight = node('td', '', '');
                weight.append(node('div', 'fw-semibold ticket-weight', kg(ticket[`peso_bruto_${etapa}_kg`])));
                if (ticket[`fecha_${etapa}`]) {
                    weight.append(node('div', 'small text-muted', date(ticket[`fecha_${etapa}`])));
                    if (etapa === 'final') {
                        weight.append(node('div', 'small text-muted', `${ticket[`responsable_${etapa}`]} · ${ticket[`balanza_${etapa}`]}`));
                    }
                }
                row.append(weight);
            }
            row.append(node('td', 'fw-bold text-primary ticket-weight', ticket.diferencia_kg == null ? '—' : kg(ticket.diferencia_kg)));
            const state = node('td', '', '');
            const badgeClass = ticket.estado === 'COMPLETADO' ? 'bg-success'
                : ticket.estado === 'PENDIENTE_INICIAL' ? 'bg-danger'
                : ticket.estado === 'PENDIENTE_FINAL' ? 'bg-warning text-dark' : 'bg-secondary';
            state.append(node('span', `badge ${badgeClass}`, labels[ticket.estado]));
            const actions = node('td', 'ticket-actions', '');
            const controls = node('div', 'd-flex flex-column align-items-start gap-2', '');
            if (panel.dataset.puedeVerIngresos === 'true') {
                const link = node('a', 'btn btn-sm btn-outline-secondary', 'Ver ingreso');
                link.href = `/ingresos/${encodeURIComponent(ticket.id)}/detalle`;
                controls.append(link);
            }
            if (['PENDIENTE_INICIAL', 'PENDIENTE_FINAL'].includes(ticket.estado)) {
                const button = node('button', 'btn btn-sm btn-primary', 'Pesar');
                button.type = 'button';
                button.dataset.pesar = String(ticket.id);
                button.dataset.patente = ticket.patente || 'Sin patente';
                button.dataset.etapa = ticket.estado === 'PENDIENTE_INICIAL' ? 'INICIAL' : 'FINAL';
                controls.append(button);
            }
            actions.append(controls);
            row.append(state, actions);
            return row;
        }));
        updateButtons();
    }

    function renderPagination() {
        pagination.replaceChildren();
        paginationNav.hidden = pages <= 1;
        if (pages <= 1) return;
        function link(text, number, label, disabled = false) {
            const active = !label && number === page;
            const item = node('li', `page-item${disabled ? ' disabled' : active ? ' active' : ''}`, '');
            const control = node(disabled ? 'span' : 'a', 'page-link', text);
            if (!disabled) {
                control.href = pageUrl(number);
                control.dataset.page = String(number);
            }
            if (label) control.setAttribute('aria-label', label);
            if (active) control.setAttribute('aria-current', 'page');
            item.append(control);
            pagination.append(item);
        }
        function dots() {
            const item = node('li', 'page-item disabled', '');
            item.append(node('span', 'page-link', '…'));
            pagination.append(item);
        }
        link('««', 1, 'Primera', page === 1);
        link('«', page - 1, 'Anterior', page === 1);
        const end = Math.min(pages, Math.max(1, page - 2) + 4);
        const start = Math.max(1, end - 4);
        if (start > 1) {
            link('1', 1);
            if (start > 2) dots();
        }
        for (let number = start; number <= end; number++) link(String(number), number);
        if (end < pages) {
            if (end < pages - 1) dots();
            link(String(pages), pages);
        }
        link('»', page + 1, 'Siguiente', page === pages);
        link('»»', pages, 'Última', page === pages);
    }

    async function refresh() {
        const id = ++requestId;
        loading?.abort();
        const controller = new AbortController();
        loading = controller;
        try {
            const response = await fetch(`/api/balanzas/tickets?${new URLSearchParams({ estado: stateSelect.value, page, limit, ...filters })}`, {
                credentials: 'same-origin', cache: 'no-store', signal: controller.signal
            });
            const data = await response.json();
            if (!response.ok) throw new Error(data.error || data.message || 'No se pudieron cargar los vehículos.');
            if (id !== requestId) return;
            page = data.pagina;
            pages = data.paginas;
            limit = data.limite;
            limitSelect.value = String(limit);
            window.history.replaceState(window.history.state, '', pageUrl());
            render(data.tickets);
            message.textContent = data.total ? '' : 'No hay vehículos para este estado.';
            message.className = 'small text-muted';
            pageLabel.textContent = `Mostrando ${data.tickets.length} de ${data.total} registros`;
            renderPagination();
        } catch (error) {
            if (error.name === 'AbortError' || id !== requestId) return;
            list.replaceChildren();
            pagination.replaceChildren();
            paginationNav.hidden = true;
            pageLabel.textContent = '';
            message.textContent = error.message;
            message.className = 'small text-danger';
        }
    }

    list.addEventListener('click', async event => {
        const button = event.target.closest('[data-pesar]');
        const reading = currentReading();
        if (!button || busy || !reading) return;
        const ticketId = button.dataset.pesar;
        const patente = button.dataset.patente;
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
            result.textContent = `${patente}: pesaje ${etapa === 'INICIAL' ? 'entrada' : 'salida'} confirmado · ${kg(data.pesaje.pesoKg)} ${data.pesaje.tipoPeso}.`;
            if (data.pesaje.nfu) {
                result.textContent += data.pesaje.nfu.cantidad > 0
                    ? ` Se sumaron ${kg(data.pesaje.nfu.cantidad)} a ${data.pesaje.nfu.categoria}.`
                    : ' Sin diferencia de peso para sumar.';
            }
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
    filterForm.addEventListener('submit', event => { event.preventDefault(); applyFilters(); });
    clearFilters.addEventListener('click', () => {
        plateInput.value = '';
        companyInput.value = '';
        stateSelect.value = 'pendientes';
        applyFilters();
    });
    stateSelect.addEventListener('change', applyFilters);
    limitSelect.addEventListener('change', () => { limit = Number(limitSelect.value); page = 1; navigate(); });
    pagination.addEventListener('click', event => {
        const link = event.target.closest('a[data-page]');
        if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        const number = Number(link.dataset.page);
        if (number !== page && number >= 1 && number <= pages) { page = number; navigate(); }
    });
    window.addEventListener('popstate', () => { readLocation(); refresh(); });
    window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
    document.addEventListener('balanzas:lecturas', event => updateReadings(event.detail));
    document.addEventListener('balanzas:tickets-changed', refresh);
    window.addEventListener('pagehide', () => loading?.abort());
    readLocation();
    refresh(); // Carga inicial; las siguientes actualizaciones llegan por evento, sin polling.
});
