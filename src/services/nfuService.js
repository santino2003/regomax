const nfuRepository = require('../repositories/nfuRepository');
const clienteNFURepository = require('../repositories/clienteNFURepository');

/**
 * Registrar un nuevo ingreso de NFU
 */
const registrarIngresoNFU = async (fecha, cantidad, responsable, cliente_id = null, categoria = null, tipo = null) => {
  try {
    // Validar datos
    if (!fecha || !cantidad) {
      throw new Error('Fecha y cantidad son obligatorios');
    }

    if (!cliente_id) {
      throw new Error('El cliente es obligatorio');
    }

    if (!categoria) {
      throw new Error('La categoría es obligatoria');
    }

    if (!tipo) {
      throw new Error('El tipo es obligatorio');
    }

    const cantidadNum = parseFloat(cantidad);
    if (isNaN(cantidadNum) || cantidadNum <= 0) {
      throw new Error('La cantidad debe ser un número positivo');
    }

    // Insertar en la base de datos
    const id = await nfuRepository.insertarNFU(fecha, cantidadNum, responsable, cliente_id, categoria, tipo);
    
    return {
      id,
      fecha,
      cantidad: cantidadNum,
      responsable,
      cliente_id,
      categoria,
      tipo
    };
  } catch (error) {
    console.error('Error en nfuService.registrarIngresoNFU:', error);
    throw error;
  }
};

/**
 * Obtener todos los registros de NFU
 */
const obtenerTodosNFU = async () => {
  try {
    return await nfuRepository.obtenerTodosNFU();
  } catch (error) {
    console.error('Error en nfuService.obtenerTodosNFU:', error);
    throw error;
  }
};

/**
 * Obtener registros NFU con paginación y filtros
 */
const obtenerRegistrosNFU = async (page, limit, filtros) => {
  try {
    return await nfuRepository.obtenerRegistrosNFU(page, limit, filtros);
  } catch (error) {
    console.error('Error en nfuService.obtenerRegistrosNFU:', error);
    throw error;
  }
};

/**
 * Obtener registros NFU con filtros (sin paginación, para exportar)
 */
const obtenerConFiltros = async (filtros) => {
  try {
    return await nfuRepository.obtenerConFiltros(filtros);
  } catch (error) {
    console.error('Error en nfuService.obtenerConFiltros:', error);
    throw error;
  }
};

// La cantidad ya fue calculada desde los dos pesajes del servidor; nunca desde el body.
const registrarIngresoDesdeBalanza = async (ingreso, cantidad, responsable, connection) => {
  const fallo = message => Object.assign(new Error(message), { status: 409 });
  if (!connection) throw fallo('El ingreso NFU requiere la transacción del pesaje.');
  if (!['NFU', 'CNFU'].includes(ingreso.motivo)) throw fallo('Edite el ingreso y seleccione NFU o CNFU antes de pesar la salida.');
  const clienteId = Number(ingreso.cliente_nfu_id);
  if (!Number.isSafeInteger(clienteId) || clienteId <= 0 || !['Auto', 'Camion', 'Mix', 'Otros'].includes(ingreso.nfu_tipo)) {
    throw fallo('Complete el cliente y el tipo de neumático editando el ingreso antes de pesar la salida.');
  }
  if (!Number.isFinite(cantidad) || cantidad < 0) throw fallo('La diferencia de pesajes no es válida.');
  const cliente = await clienteNFURepository.obtenerPorId(clienteId, connection);
  if (!cliente) throw fallo('El cliente NFU ya no existe. Revise el ingreso.');
  if (cantidad === 0) return { id: null, cantidad: 0, categoria: ingreso.motivo };
  const id = await nfuRepository.insertarDesdeBalanza({ ingresoId: ingreso.id, fecha: ingreso.fecha_movimiento,
    cantidad, responsable, clienteId, categoria: ingreso.motivo, tipo: ingreso.nfu_tipo }, connection);
  return { id, cantidad, categoria: ingreso.motivo };
};

module.exports = {
  registrarIngresoDesdeBalanza,
  registrarIngresoNFU,
  obtenerTodosNFU,
  obtenerRegistrosNFU,
  obtenerConFiltros
};
