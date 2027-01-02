const db = require('../config/db');
const repository = require('../repositories/balanzaTicketRepository');
const movimientos = require('../repositories/movimientoIngresoRepository');
const events = require('./balanzaTicketEvents');
const nfuService = require('./nfuService');

const MOTIVOS = new Set(['NFU', 'CNFU', 'CNFU/NFU', 'Logística', 'Basura', 'Acero']);
function error(message, status = 409) {
    return Object.assign(new Error(message), { status });
}

function bruto(peso, tara, tipo) {
    if (peso === null || peso === undefined) return null;
    return Number(peso) + (tipo === 'neto' ? Number(tara) : 0);
}

function createBalanzaTicketService(balanzaService) {
    return {
        async listar(query = {}) {
            const estado = query.estado || 'pendientes';
            if (!['pendientes', 'completados', 'todos'].includes(estado)) throw error('Estado de tickets inválido.', 400);
            const filtros = {};
            for (const [campo, maxLength] of [['patente', 20], ['empresa', 255]]) {
                const value = query[campo];
                if (value === undefined || value === null || value === '') continue;
                if (typeof value !== 'string' || value.length > maxLength || /[\x00-\x1f\x7f]/.test(value)) {
                    throw error(`Revise el filtro ${campo}.`, 400);
                }
                const normalized = value.trim();
                if (normalized) filtros[campo] = campo === 'patente' ? normalized.toUpperCase() : normalized;
            }
            const solicitado = Number(query.limit);
            const limite = [10, 25, 50, 100].includes(solicitado) ? solicitado : 25;
            const total = await repository.contar(estado, filtros);
            const paginas = Math.max(1, Math.ceil(total / limite));
            const numero = Number(query.page);
            const pagina = Math.min(Number.isSafeInteger(numero) && numero > 0 ? numero : 1, paginas);
            const rows = await repository.listar(estado, limite, (pagina - 1) * limite, filtros);
            const tickets = rows.map(row => {
                const inicial = bruto(row.peso_inicial_kg, row.tara_inicial_kg, row.tipo_inicial);
                const final = bruto(row.peso_final_kg, row.tara_final_kg, row.tipo_final);
                return { ...row, peso_bruto_inicial_kg: inicial, peso_bruto_final_kg: final,
                    diferencia_kg: inicial !== null && final !== null ? Math.abs(final - inicial) : null,
                    estado: final !== null ? 'COMPLETADO' : row.egreso_id ? 'EGRESADO_INCOMPLETO'
                        : inicial !== null ? 'PENDIENTE_FINAL' : 'PENDIENTE_INICIAL' };
            });
            return { tickets, total, pagina, paginas, estado, limite, filtros };
        },

        async confirmar(ingresoId, datos, responsable) {
            if (!['string', 'number'].includes(typeof ingresoId) || !/^[1-9]\d*$/.test(String(ingresoId))
                || !Number.isSafeInteger(Number(ingresoId))) throw error('Seleccione un ticket válido.', 400);
            const { etapa, balanzaId, timestamp } = datos || {};
            if (!['INICIAL', 'FINAL'].includes(etapa) || typeof balanzaId !== 'string' || !balanzaId
                || typeof timestamp !== 'string' || !Number.isFinite(Date.parse(timestamp))) {
                throw error('Seleccione una etapa y una lectura de balanza válidas.', 400);
            }
            if (typeof responsable !== 'string' || !responsable.trim() || responsable.length > 100) {
                throw error('Usuario responsable inválido.', 400);
            }
            const result = await db.withTransaction(async connection => {
                // Mismo bloqueo que editar/egresar: serializa dos operadores y evita confirmar tras un egreso.
                const ingreso = await movimientos.obtenerParaEgreso(Number(ingresoId), connection);
                if (!ingreso) throw error('El ticket no existe.', 404);
                if (ingreso.tipo_movimiento !== 'INGRESO' || !MOTIVOS.has(ingreso.motivo)
                    || ingreso.estado_ingreso !== 'INGRESADO') throw error('Este ingreso no está habilitado para balanza.');
                if (await movimientos.obtenerEgreso(Number(ingresoId), connection)) throw error('El vehículo ya tiene egreso registrado.');
                const pesajes = await repository.obtenerPesajes(Number(ingresoId), connection);
                if (pesajes.some(p => p.etapa === etapa)) throw error('Este pesaje ya fue confirmado. Actualice el ticket.');
                const inicial = pesajes.find(p => p.etapa === 'INICIAL');
                if (etapa === 'FINAL' && !inicial) throw error('Primero debe confirmar el pesaje inicial.');
                // Tomar el peso del servidor después de esperar los bloqueos de MySQL, nunca del body.
                const reading = balanzaService.requireConfirmableReading(balanzaId, timestamp);
                if (etapa === 'FINAL' && Date.parse(reading.timestamp) <= Date.parse(inicial.timestamp_lectura)) {
                    throw error('El pesaje final requiere una lectura posterior al inicial.');
                }
                const pesaje = await repository.guardar(Number(ingresoId), etapa, reading, responsable, connection);
                if (etapa === 'FINAL' && ['NFU', 'CNFU', 'CNFU/NFU'].includes(ingreso.motivo)) {
                    const diferencia = Math.round(Math.abs(bruto(inicial.peso_kg, inicial.tara_kg, inicial.tipo_peso)
                        - bruto(reading.pesoKg, reading.taraKg, reading.tipoPeso)) * 1000) / 1000;
                    const nfu = await nfuService.registrarIngresoDesdeBalanza(ingreso, diferencia, responsable, connection);
                    return { ...pesaje, nfu };
                }
                return pesaje;
            });
            events.emit('changed'); // Sólo después del commit; no notificar un pesaje que se revirtió.
            return result;
        }
    };
}

module.exports = { createBalanzaTicketService };
