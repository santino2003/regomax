document.body.dataset.allowBackNavigation = 'true';

document.addEventListener('DOMContentLoaded', () => {
    let procesando = false;

    for (const [accion, titulo, parametro] of [['ingreso', 'Ingreso', 'registrado'], ['egreso', 'Egreso', 'egreso'], ['espera', 'EliminarEspera', 'espera_eliminada']]) {
        const eliminar = accion === 'espera';
        const textoError = eliminar ? 'No se pudo eliminar la espera. Intente nuevamente.' : `No se pudo registrar el ${accion}. Intente nuevamente.`;
        const elementoModal = document.getElementById('modal' + titulo);
        const confirmar = document.getElementById('confirmar' + titulo);
        const errorMovimiento = document.getElementById('error' + titulo);
        let ingresoSeleccionado = null;

        document.querySelectorAll(eliminar ? '[data-eliminar-espera]' : `[data-dar-${accion}]`).forEach(boton => {
            boton.addEventListener('click', () => {
                if (procesando) return;
                ingresoSeleccionado = boton.dataset.ingresoId;
                document.getElementById(accion + 'Ingreso').textContent = '#' + ingresoSeleccionado;
                for (const campo of ['persona', 'patente', 'empresa', 'fecha']) {
                    const id = accion + campo[0].toUpperCase() + campo.slice(1);
                    document.getElementById(id).textContent = boton.dataset[campo];
                }
                errorMovimiento.classList.add('d-none');
                errorMovimiento.replaceChildren();
                bootstrap.Modal.getOrCreateInstance(elementoModal).show();
            });
        });

        elementoModal.addEventListener('hidden.bs.modal', () => { ingresoSeleccionado = null; });

        confirmar.addEventListener('click', async () => {
            if (procesando || !ingresoSeleccionado) return;
            procesando = true;
            errorMovimiento.classList.add('d-none');
            const botones = elementoModal.querySelectorAll('button');
            botones.forEach(boton => { boton.disabled = true; });
            confirmar.textContent = eliminar ? 'Eliminando espera...' : `Registrando ${accion}...`;
            let registrado = false;
            try {
                const response = await fetch(`/api/ingresos/movimientos/${encodeURIComponent(ingresoSeleccionado)}/${accion}`, {
                    method: eliminar ? 'DELETE' : 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{}'
                });
                if (response.redirected || response.status === 401) {
                    window.location.href = '/login';
                    return;
                }
                const data = await response.json();
                if (!response.ok || !data.success) {
                    throw new Error(data.message || data.error || textoError);
                }
                registrado = true;
                const url = new URL(window.location.href);
                for (const flag of ['registrado', 'egreso', 'espera_eliminada']) url.searchParams.delete(flag);
                url.searchParams.set(parametro, '1');
                window.location.href = url.href;
            } catch (error) {
                errorMovimiento.textContent = error.message || textoError;
                const recargar = document.createElement('a');
                recargar.href = window.location.href;
                recargar.className = 'd-block mt-2';
                recargar.textContent = 'Actualizar listado';
                errorMovimiento.appendChild(recargar);
                errorMovimiento.classList.remove('d-none');
            } finally {
                procesando = registrado;
                botones.forEach(boton => { boton.disabled = registrado; });
                confirmar.textContent = eliminar
                    ? (registrado ? 'Espera eliminada' : 'Eliminar')
                    : (registrado ? `${titulo} registrado` : accion === 'ingreso' ? 'Ingresar' : `Confirmar ${accion}`);
            }
        });
    }
});
