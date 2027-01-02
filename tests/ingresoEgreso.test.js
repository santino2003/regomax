const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ejs = require('ejs');
const { loadModule, dispatch } = require('../test-support/loadModule');
const fechaUtils = require('../src/utils/fecha');

mock.method(console, 'error', () => {});

function crearRutas(registrarMovimiento = async id => ({ id: 42, ingreso_id: Number(id), tipo_movimiento: 'EGRESO' }), accion = 'egreso') {
  const metodo = { ingreso: 'registrarIngreso', egreso: 'registrarEgreso', editar: 'editarIngreso', espera: 'eliminarEspera' }[accion];
  const servicio = { [metodo]: mock.fn(registrarMovimiento) };
  const controlador = loadModule('src/controllers/ingresoController.js', { '../services/ingresoService': servicio });
  const cuentas = {
    operador: { username: 'operador', role: 'user', permissions: { 'ingresos:create': true } },
    sinPermiso: { username: 'otro', role: 'user', permissions: {} }
  };
  const autenticacion = loadModule('src/middleware/auth.js', { '../utils/hash': { verifyToken: token => cuentas[token] } });
  const rutas = loadModule('src/routes/ingresoRoutes.js', {
    '../controllers/ingresoController': controlador, '../middleware/auth': autenticacion,
    '../controllers/personalController': { registrarIngreso(req, res) { res.json({ success: true }); } }
  });
  const url = accion === 'editar' ? '/movimientos/7' : `/movimientos/7/${accion}`;
  return { servicio, solicitar: token => dispatch(rutas, {
    method: accion === 'editar' ? 'PUT' : accion === 'espera' ? 'DELETE' : 'POST', url, originalUrl: '/api/ingresos' + url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: { nombre: 'Persona manipulada', ingreso_id: 99, fecha_movimiento: '2000-01-01' }
  }) };
}

test('Egresos: la ruta exige sesión y el permiso de ingresos antes de registrar una salida', async () => {
  const f = crearRutas();
  assert.equal((await f.solicitar(null)).status, 401);
  assert.equal((await f.solicitar('sinPermiso')).status, 403);
  assert.equal(f.servicio.registrarEgreso.mock.callCount(), 0);
});

test('Edición: la API devuelve conflicto si el ingreso ya tiene un egreso registrado', async () => {
  const mensaje = 'No se puede editar un ingreso que ya tiene un egreso registrado.';
  const f = crearRutas(async () => { throw Object.assign(new Error(mensaje), { status: 409 }); }, 'editar');
  assert.deepEqual(await f.solicitar('operador'), { status: 409, data: { success: false, error: mensaje } });
});

test('Edición: un enlace directo solo abre el formulario mientras no haya egreso', async () => {
  for (const egresoId of [null, 42]) {
    const servicio = {
      obtenerDetalle: mock.fn(async () => ({ id: 7, tipo_movimiento: 'INGRESO', egreso_id: egresoId })),
      obtenerDatosNuevoIngreso: mock.fn(async () => ({}))
    };
    const controlador = loadModule('src/controllers/ingresoController.js', { '../services/ingresoService': servicio });
    const res = { statusCode: 200, status(codigo) { this.statusCode = codigo; return this; }, render: mock.fn() };
    await controlador.vistaEditarIngreso({ params: { id: '7' }, query: { page: '2' }, user: { username: 'operador' } }, res);
    assert.equal(res.statusCode, egresoId ? 409 : 200);
    const [vista, datos] = res.render.mock.calls[0].arguments;
    assert.equal(vista, egresoId ? 'ingresoDetalle' : 'ingresosEditar');
    assert.equal(datos.pagina, 2);
    assert.equal(servicio.obtenerDatosNuevoIngreso.mock.callCount(), egresoId ? 0 : 1);
    if (egresoId) assert.match(datos.errorDetalle, /ya tiene un egreso registrado/);
  }
});

test('Espera: Dar ingreso exige sesión y permiso y utiliza solo el identificador de la URL', async () => {
  const f = crearRutas(async id => ({ id: Number(id), estado_ingreso: 'INGRESADO' }), 'ingreso');
  assert.equal((await f.solicitar(null)).status, 401);
  assert.equal((await f.solicitar('sinPermiso')).status, 403);
  assert.equal(f.servicio.registrarIngreso.mock.callCount(), 0);
  assert.deepEqual(await f.solicitar('operador'), {
    status: 200, data: { success: true, movimiento: { id: 7, estado_ingreso: 'INGRESADO' } }
  });
  assert.deepEqual(f.servicio.registrarIngreso.mock.calls[0].arguments, ['7']);
});

test('Espera: la confirmación informa conflictos y oculta los errores internos', async () => {
  for (const status of [400, 404, 409, undefined]) {
    const f = crearRutas(async () => { throw Object.assign(new Error('Detalle de la falla'), { status }); }, 'ingreso');
    const respuesta = await f.solicitar('operador');
    assert.equal(respuesta.status, status || 500);
    assert.equal(respuesta.data.error, status ? 'Detalle de la falla' : 'No se pudo confirmar el ingreso. Intente nuevamente.');
  }
});

test('Espera: la eliminación exige sesión y permiso de ingresos y sólo usa el id de la URL', async () => {
  const f = crearRutas(async id => ({ id: Number(id), archivo_jpg: null }), 'espera');
  assert.equal((await f.solicitar(null)).status, 401);
  assert.equal((await f.solicitar('sinPermiso')).status, 403);
  assert.equal(f.servicio.eliminarEspera.mock.callCount(), 0);
  assert.deepEqual(await f.solicitar('operador'), { status: 200, data: { success: true, id: 7 } });
  assert.deepEqual(f.servicio.eliminarEspera.mock.calls[0].arguments, ['7']);
});

test('Espera: la eliminación conserva los conflictos y no expone errores internos', async () => {
  for (const status of [400, 404, 409, undefined]) {
    const f = crearRutas(async () => { throw Object.assign(new Error('Detalle interno'), { status }); }, 'espera');
    const response = await f.solicitar('operador');
    assert.equal(response.status, status || 500);
    assert.equal(response.data.error, status ? 'Detalle interno' : 'No se pudo eliminar la espera. Intente nuevamente.');
  }
});

test('Espera: el repositorio limita el borrado a un vehículo en espera sin movimientos vinculados', async () => {
  const query = mock.fn(async () => ({ affectedRows: 1 }));
  const repository = loadModule('src/repositories/movimientoIngresoRepository.js', { '../config/db': { query } });
  const connection = {};
  assert.equal(await repository.eliminarEspera(7, connection), true);
  const [sql, params, received] = query.mock.calls[0].arguments;
  assert.match(sql, /DELETE ingreso/);
  assert.match(sql, /tipo_movimiento = 'INGRESO'/);
  assert.match(sql, /estado_ingreso = 'EN_ESPERA'/);
  assert.match(sql, /motivo <> 'Personal'/);
  assert.match(sql, /egreso.id IS NULL/);
  assert.deepEqual(params, [7]);
  assert.equal(received, connection);
  query.mock.mockImplementation(async () => ({ affectedRows: 0 }));
  assert.equal(await repository.eliminarEspera(7, connection), false);
});

test('Egresos: la ruta utiliza el ingreso de la URL y descarta los datos enviados por el cliente', async () => {
  const f = crearRutas();
  assert.deepEqual(await f.solicitar('operador'), {
    status: 201, data: { success: true, movimiento: { id: 42, ingreso_id: 7, tipo_movimiento: 'EGRESO' } }
  });
  assert.deepEqual(f.servicio.registrarEgreso.mock.calls[0].arguments, ['7']);
});

for (const status of [400, 404, 409, undefined]) {
  test(`Egresos: la ruta conserva el estado ${status || 500} sin exponer errores internos`, async () => {
    const f = crearRutas(async () => { throw Object.assign(new Error('Detalle de la falla'), { status }); });
    const respuesta = await f.solicitar('operador');
    assert.equal(respuesta.status, status || 500);
    assert.equal(respuesta.data.success, false);
    assert.equal(respuesta.data.error, status ? 'Detalle de la falla' : 'No se pudo registrar el egreso. Intente nuevamente.');
  });
}

test('Egresos: el repositorio bloquea el ingreso y consulta la salida usando la misma conexión', async () => {
  const conexion = {};
  const ingreso = { id: 7, tipo_movimiento: 'INGRESO' };
  const query = mock.fn(async () => [ingreso]);
  const repositorio = loadModule('src/repositories/movimientoIngresoRepository.js', { '../config/db': { query } });
  assert.equal(await repositorio.obtenerParaEgreso(7, conexion), ingreso);
  await repositorio.obtenerEgreso(7, conexion);
  for (const llamada of query.mock.calls) {
    const [sql, parametros, recibida] = llamada.arguments;
    assert.match(sql, /FOR UPDATE/);
    assert.deepEqual(parametros, [7]);
    assert.equal(recibida, conexion);
  }
  assert.match(query.mock.calls[1].arguments[0], /WHERE ingreso_id = \?/);
});

test('Ingresos y egresos: guardan la hora argentina aunque el servidor esté en Estados Unidos', async t => {
  const zonaOriginal = process.env.TZ;
  process.env.TZ = 'America/New_York';
  t.after(() => {
    if (zonaOriginal === undefined) delete process.env.TZ;
    else process.env.TZ = zonaOriginal;
  });
  const ahora = new Date('2026-11-28T02:30:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: ahora });
  const conexion = {};
  const query = mock.fn(async () => ({ insertId: 42 }));
  const repositorio = loadModule('src/repositories/movimientoIngresoRepository.js', { '../config/db': { query } });
  for (const tipo of ['INGRESO', 'EGRESO']) {
    const movimiento = { tipo_movimiento: tipo, ingreso_id: tipo === 'EGRESO' ? 7 : null, motivo: 'CNFU/NFU',
      nombre: 'Ana', apellido: 'García', patente: 'AB123CD', empresa: 'Empresa de prueba',
      fecha_movimiento: '2000-01-01 00:00:00' };
    assert.deepEqual(await repositorio.crear(movimiento, conexion), { id: 42, ...movimiento,
      estado_ingreso: 'INGRESADO', fecha_espera: null, fecha_movimiento: ahora });
    const [sql, parametros, recibida] = query.mock.calls.at(-1).arguments;
    assert.match(sql, /empresa_ingreso_id, cliente_nfu_id, nfu_tipo, fecha_movimiento, estado_ingreso, fecha_espera\)/);
    assert.deepEqual(parametros, [tipo, 'CNFU/NFU', 'Ana', 'García', 'AB123CD', 'Empresa de prueba',
      movimiento.ingreso_id, null, null, null, null, null, null, null, null, null, null, '2026-11-27 23:30:00', 'INGRESADO', null]);
    assert.equal(recibida, conexion);
  }
});

test('Espera: las fechas de espera y entrada usan la hora argentina y la confirmación conserva el registro', async t => {
  const ahora = new Date('2026-12-10T02:30:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: ahora });
  const conexion = {};
  const query = mock.fn(async sql => sql.startsWith('INSERT') ? { insertId: 7 } : { affectedRows: 1 });
  const repositorio = loadModule('src/repositories/movimientoIngresoRepository.js', { '../config/db': { query } });
  const espera = await repositorio.crear({ tipo_movimiento: 'INGRESO', estado_ingreso: 'EN_ESPERA', motivo: 'Logística',
    nombre: 'Ana', apellido: 'García', patente: 'AB123CD', fecha_espera: '2000-01-01' }, conexion);
  assert.deepEqual(espera.fecha_espera, ahora);
  assert.deepEqual(query.mock.calls[0].arguments[1].slice(-3), ['2026-12-09 23:30:00', 'EN_ESPERA', '2026-12-09 23:30:00']);
  t.mock.timers.tick(3600000);
  assert.deepEqual(await repositorio.confirmarIngreso(7, conexion), {
    id: 7, estado_ingreso: 'INGRESADO', fecha_movimiento: new Date('2026-12-10T03:30:00Z')
  });
  const [sql, parametros, recibida] = query.mock.calls[1].arguments;
  assert.deepEqual(parametros, ['2026-12-10 00:30:00', 7]);
  assert.equal(recibida, conexion);
  assert.match(sql, /estado_ingreso = 'EN_ESPERA'/);
  assert.doesNotMatch(sql, /fecha_espera\s*=/);
  query.mock.mockImplementation(async () => ({ affectedRows: 0 }));
  assert.equal(await repositorio.confirmarIngreso(7, conexion), null);
});

async function renderizarListado(movimientos, extras = {}) {
  return ejs.renderFile(path.resolve(__dirname, '../views/ingresosListado.ejs'), {
    username: 'operador', registrado: false, egresoRegistrado: false, errorListado: false,
    movimientos, total: movimientos.length, pagina: 2, paginas: 3, fechaUtils, ...extras
  });
}

test('Egresos: el listado ofrece Dar egreso solo para ingresos sin salida y muestra la empresa', async () => {
  const base = { motivo: 'CNFU/NFU', nombre: 'Ana', apellido: 'García', patente: 'AB123CD', empresa: 'Empresa de prueba',
    fecha_movimiento: new Date('2026-11-23T15:00:00Z') };
  const html = await renderizarListado([
    { ...base, id: 7, tipo_movimiento: 'INGRESO', egreso_id: null },
    { ...base, id: 8, tipo_movimiento: 'INGRESO', egreso_id: 42, fecha_egreso: base.fecha_movimiento },
    { ...base, id: 42, tipo_movimiento: 'EGRESO', ingreso_id: 8 }
  ], { egresoRegistrado: true });
  assert.equal((html.match(/data-dar-egreso/g) || []).length, 1);
  assert.match(html, /data-ingreso-id="7"/);
  assert.match(html, /Egresado/);
  assert.match(html, /Ingreso #8/);
  assert.match(html, /Empresa de prueba/);
  assert.match(html, /Egreso registrado correctamente/);
  assert.match(html, /page=1/);
  assert.match(html, /page=3/);
});

test('Espera: el listado ofrece Dar ingreso solo a vehículos en espera y mantiene Dar egreso para personal', async () => {
  const base = { motivo: 'Logística', nombre: 'Ana', apellido: 'García', patente: 'AB123CD', empresa: 'Empresa',
    fecha_movimiento: new Date('2026-12-10T15:00:00Z') };
  const html = await renderizarListado([
    { ...base, id: 7, tipo_movimiento: 'INGRESO', estado_ingreso: 'EN_ESPERA', fecha_espera: base.fecha_movimiento },
    { ...base, id: 8, tipo_movimiento: 'INGRESO', estado_ingreso: 'INGRESADO', fecha_espera: base.fecha_movimiento },
    { ...base, id: 9, tipo_movimiento: 'INGRESO', motivo: 'Personal', estado_ingreso: 'INGRESADO' },
    { ...base, id: 10, tipo_movimiento: 'INGRESO', egreso_id: 42, estado_ingreso: 'INGRESADO' }
  ], { filtros: { estado: 'en_espera' } });
  const filas = html.match(/<tr>[\s\S]*?<\/tr>/g);
  const espera = filas.find(fila => fila.includes('<td>7</td>'));
  assert.match(espera, /data-dar-ingreso/);
  assert.match(espera, /data-eliminar-espera/);
  assert.match(espera, /En espera/);
  assert.doesNotMatch(espera, /data-dar-egreso/);
  const ingresado = filas.find(fila => fila.includes('<td>8</td>'));
  assert.match(ingresado, /Sin egreso vinculado/);
  assert.match(ingresado, /data-dar-egreso/);
  assert.doesNotMatch(ingresado, /data-dar-ingreso/);
  assert.doesNotMatch(ingresado, /data-eliminar-espera/);
  assert.equal((html.match(/data-dar-ingreso/g) || []).length, 1);
  assert.equal((html.match(/data-dar-egreso/g) || []).length, 2);
  assert.equal((html.match(/data-eliminar-espera/g) || []).length, 1);
  assert.match(filas.find(fila => fila.includes('<td>9</td>')), /data-dar-egreso/);
  assert.match(html, /value="en_espera" selected/);
  assert.match(html, /estado=en_espera/);
  assert.match(html, /id="confirmarIngreso"/);
});

test('Edición: listado y detalle ofrecen editar solo antes del egreso, también para personal', async () => {
  for (const motivo of ['Logística', 'Personal']) {
    const base = { motivo, nombre: 'Ana', apellido: 'García', patente: 'AB123CD', adjuntos: [],
      fecha_movimiento: new Date('2026-12-11T15:00:00Z') };
    const movimientos = [
      { ...base, id: 7, tipo_movimiento: 'INGRESO', estado_ingreso: 'EN_ESPERA' },
      { ...base, id: 8, tipo_movimiento: 'INGRESO', estado_ingreso: 'INGRESADO' },
      { ...base, id: 9, tipo_movimiento: 'INGRESO', egreso_id: 42 },
      { ...base, id: 42, tipo_movimiento: 'EGRESO', ingreso_id: 9 }
    ];
    const listado = await renderizarListado(movimientos);
    const filas = listado.match(/<tr>[\s\S]*?<\/tr>/g);
    for (const movimiento of movimientos) {
      const fila = filas.find(valor => valor.includes(`<td>${movimiento.id}</td>`));
      const detalle = await ejs.renderFile(path.resolve(__dirname, '../views/ingresoDetalle.ejs'), {
        username: 'operador', pagina: 1, errorDetalle: null, fechaUtils, movimiento
      });
      for (const html of [fila, detalle]) {
        if (movimiento.id === 7 || movimiento.id === 8) assert.match(html, /\/editar\?page=/);
        else assert.doesNotMatch(html, /\/editar\?page=/);
        assert.match(html, /\/ingresos\//);
      }
    }
  }
});

test('Espera: el detalle distingue la espera y conserva ambas fechas después del ingreso', async () => {
  for (const estado of ['EN_ESPERA', 'INGRESADO']) {
    const html = await ejs.renderFile(path.resolve(__dirname, '../views/ingresoDetalle.ejs'), {
      username: 'operador', pagina: 1, errorDetalle: null, fechaUtils,
      movimiento: { id: 7, tipo_movimiento: 'INGRESO', estado_ingreso: estado, motivo: 'Logística',
        nombre: 'Ana', apellido: 'García', patente: 'AB123CD', adjuntos: [],
        fecha_movimiento: new Date('2026-12-10T15:00:00Z'), fecha_espera: new Date('2026-12-10T14:00:00Z') }
    });
    assert.match(html, /En espera desde/);
    assert.match(html, estado === 'EN_ESPERA' ? /En espera/ : /Sin egreso vinculado/);
    if (estado === 'INGRESADO') {
      assert.match(html, /11:00/);
      assert.match(html, /12:00/);
    }
  }
});

test('Espera: el filtro separa los vehículos en espera de los ingresos efectivos', async () => {
  const query = mock.fn(async sql => sql.includes('COUNT(*)') ? [{ total: 0 }] : []);
  const repositorio = loadModule('src/repositories/movimientoIngresoRepository.js', { '../config/db': { query } });
  for (const [estado, esperado] of [['en_espera', 'EN_ESPERA'], ['pendientes', 'INGRESADO']]) {
    await repositorio.contar({ estado });
    await repositorio.listar(50, 0, { estado });
    for (const llamada of query.mock.calls.slice(-2)) {
      const where = llamada.arguments[0].split('WHERE')[1].split('ORDER BY')[0];
      assert.ok(where.includes(`movimiento.estado_ingreso = '${esperado}'`));
    }
  }
});

for (const accion of ['ingreso', 'egreso', 'espera']) {
  test(`Espera: el botón de ${accion} confirma con la API, evita doble clic y conserva filtros`, async () => {
    const elementos = new Map();
    const titulo = accion === 'ingreso' ? 'Ingreso' : accion === 'espera' ? 'EliminarEspera' : 'Egreso';
    function elemento(id) {
      if (!elementos.has(id)) elementos.set(id, { dataset: {}, eventos: {}, textContent: '',
        classList: { add() {}, remove() {} }, replaceChildren() {},
        addEventListener(evento, callback) { this.eventos[evento] = callback; },
        querySelectorAll() { return [elemento('confirmar' + titulo)]; }
      });
      return elementos.get(id);
    }
    const boton = elemento('boton');
    boton.dataset = { ingresoId: '7', persona: 'Ana', patente: 'AB123CD', empresa: 'Empresa', fecha: '10/12/2026' };
    let iniciar;
    const document = { body: { dataset: {} }, getElementById: elemento,
      querySelectorAll: selector => selector === (accion === 'espera' ? '[data-eliminar-espera]' : `[data-dar-${accion}]`) ? [boton] : [],
      addEventListener(evento, callback) { iniciar = callback; }
    };
    const window = { location: { href: 'http://localhost/ingresos/listado?estado=en_espera&page=2' } };
    const mostrar = mock.fn();
    const fetch = mock.fn(async () => ({ ok: true, json: async () => ({ success: true }) }));
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../src/assets/js/ingresosListado.js'), 'utf8'), {
      document, window, URL, fetch, bootstrap: { Modal: { getOrCreateInstance: () => ({ show: mostrar }) } }
    });
    iniciar();
    boton.eventos.click();
    assert.equal(mostrar.mock.callCount(), 1);
    assert.equal(elemento(accion + 'Patente').textContent, 'AB123CD');
    const confirmar = elemento('confirmar' + titulo);
    const envio = confirmar.eventos.click();
    await confirmar.eventos.click();
    await envio;
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(fetch.mock.calls[0].arguments[0], `/api/ingresos/movimientos/7/${accion}`);
    assert.equal(fetch.mock.calls[0].arguments[1].method, accion === 'espera' ? 'DELETE' : 'POST');
    const destino = new URL(window.location.href);
    assert.equal(destino.searchParams.get('estado'), 'en_espera');
    assert.equal(destino.searchParams.get('page'), '2');
    assert.equal(destino.searchParams.get(accion === 'ingreso' ? 'registrado' : accion === 'espera' ? 'espera_eliminada' : 'egreso'), '1');
  });
}

test('Egresos: los nombres y empresas se escapan también en los datos de confirmación', async () => {
  const ataque = '\"><img src=x onerror=alert(1)>';
  const html = await renderizarListado([{ id: 7, tipo_movimiento: 'INGRESO', nombre: ataque, apellido: ataque,
    empresa: ataque, patente: ataque, motivo: ataque, fecha_movimiento: null }]);
  assert.ok(!html.includes(ataque));
  assert.match(html, /&lt;img/);
});

test('Egresos: el listado vacío y un error de carga no ofrecen acciones sobre ingresos', async () => {
  for (const errorListado of [false, true]) {
    const html = await renderizarListado([], { errorListado });
    assert.doesNotMatch(html, /data-dar-egreso/);
    assert.match(html, errorListado ? /No se pudo cargar el listado/ : /No hay ingresos ni egresos registrados/);
  }
});

test('Ingresos y egresos: los filtros conservan la búsqueda en la paginación y escapan los textos', async () => {
  const html = await renderizarListado([], { filtros: { persona: 'Ana & García', motivo: 'Personal', estado: 'pendientes' } });
  assert.match(html, /value="Ana &amp; García"/);
  assert.match(html, /persona=Ana\+%26\+Garc%C3%ADa/);
  assert.match(html, /estado=pendientes/);
  assert.match(html, /page=3/);
});

test('Ingresos y egresos: contar y listar usan los mismos filtros y la fecha hasta incluye todo el día', async () => {
  const query = mock.fn(async sql => sql.includes('COUNT(*)') ? [{ total: 1 }] : []);
  const repositorio = loadModule('src/repositories/movimientoIngresoRepository.js', { '../config/db': { query } });
  const filtros = { persona: 'Ana García', patente: 'AB123', estado: 'pendientes', fecha_hasta: '2026-11-25' };
  await repositorio.contar(filtros);
  await repositorio.listar(50, 0, filtros);
  const [conteo, listado] = query.mock.calls.map(llamada => llamada.arguments);
  assert.deepEqual(conteo[1], ['%Ana%', '%García%', '%AB123%', '2026-11-25 00:00:00']);
  assert.deepEqual(listado[1], conteo[1]);
  for (const [sql] of [conteo, listado]) {
    assert.match(sql, /movimiento.tipo_movimiento = 'INGRESO' AND egreso.id IS NULL/);
    assert.match(sql, /fecha_movimiento < DATE_ADD\(\?, INTERVAL 1 DAY\)/);
  }
  assert.match(listado[0], /ORDER BY CASE WHEN/);
});
