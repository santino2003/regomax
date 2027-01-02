# Recepción de balanzas (MVP)

El agente existente se conecta a `wss://deb.regomax.com/api/balanzas` con
`Authorization: Bearer <REGOMAX_TOKEN>`. Se utiliza `ws` sobre el mismo servidor
HTTP y el mismo `PORT` de Express. Railway termina TLS; no se abre otro puerto.
No hay que reinstalar ni modificar el agente.

## Variables de Railway

| Variable | Valor / función |
| --- | --- |
| `REGOMAX_TOKEN` | Secreto compartido que **ya usa el agente**. Cargarlo como variable privada en Railway. Sin este valor se rechazan todos los handshakes. |
| `BALANZAS_IDS` | Lista de identificadores permitidos separados por comas. Para la instalación actual: `BALANZA-01`. Sin esta lista no se acepta ninguna balanza. |
| `NODE_ENV` | Configurar `production` en Railway para rechazar `simulation: true`. |
| `BALANZAS_MAX_AGE_MS` | Opcional, `5000` por defecto. Antigüedad máxima de origen y tiempo máximo sin recibir una lectura nueva. |
| `BALANZAS_FUTURE_TOLERANCE_MS` | Opcional, `2000` por defecto. Tolerancia al reloj del agente adelantado. |
| `BALANZAS_MAX_PAYLOAD_BYTES` | Opcional, `4096` por defecto. Tamaño máximo del mensaje completo. |
| `BALANZAS_HEARTBEAT_MS` | Opcional, `30000` por defecto. Intervalo de ping; se termina la conexión si falta el pong al siguiente intervalo. |

Los parámetros numéricos deben ser enteros positivos. Identificadores: de 1 a
64 caracteres, letras ASCII, números, guion o guion bajo. Los valores inválidos
impiden iniciar con una configuración ambigua. Las variables existentes de
Express, JWT y base de datos conservan su uso habitual. No usar el secreto del
agente en el frontend, en URLs, en logs ni en el repositorio.

## Lecturas y conexión

Se valida el JSON de texto y los campos `balanzaId`, `trama`, `timestamp` y
`simulation` (booleano obligatorio). El timestamp debe ser ISO UTC con segundos,
con o sin tres decimales, como lo envía el agente. Se descartan lecturas vencidas,
excesivamente futuras, anteriores o iguales a la última aceptada. Repetir un
timestamp no renueva su vigencia. El agente debe tener su reloj sincronizado.

Se conserva la trama original, incluido STX, y se interpreta con el protocolo
Moretti W180-T indicado a continuación. Una trama de peso cero real se conserva
como cualquier otra trama.
Los mensajes inválidos se descartan sin sustituir la última lectura; las
advertencias se limitan globalmente a una cada 30 segundos. Los mensajes que
superan el límite de tamaño cierran la conexión WebSocket con código 1009.

El handshake autentica al agente; el identificador se conoce en su primera
lectura válida. A partir de ella, la conexión queda asociada a una única balanza.
`connected` indica si queda alguna conexión asociada abierta. `fresh` indica si
la última lectura sigue vigente **tanto por su fecha de origen como por su fecha
de recepción**. Una conexión abierta que sólo responde pings puede tener
`connected: true` y `fresh: false`. La desconexión no inventa un peso cero; una
lectura recibida antes de desconectar sólo se puede consultar hasta que venza.

## Protocolo Moretti W180-T

Equipo confirmado por el usuario: Moretti W180-T, serie 202947; RS232 a 9600
baudios, 7E2. El parser usa el contrato oficial aportado por el usuario:

```text
[STX][A][B][C][PESO:6][TARA:6][CR][LF]
```

Se admiten la trama completa de 18 caracteres y el cuerpo de 16 caracteres
cuando el agente ya retiró CR/LF. No se recortan otros espacios: C puede ser un
espacio. Peso y tara deben tener exactamente seis dígitos ASCII; se rechazan
tramas incompletas, concatenadas o con campos malformados.

El byte B se interpreta mediante máscaras: `0x01` indica peso neto (sin ese bit,
bruto), `0x02` indica peso negativo, `0x04` indica fuera de rango y `0x08` indica
fuera de equilibrio. El byte C usa `0x08` para la tecla AD. No se comparan
códigos completos de estado, por lo que los bits pueden combinarse.

El factor de conversión se mantiene fijo en **1**, validado físicamente por el
usuario con 980 y 960 kg: `000980` son 980 kg y `000960` son 960 kg. No se
infieren decimales del byte A. El signo de B se aplica al peso; la tara es un
campo independiente y no se vuelve a restar del peso neto transmitido.

Se devuelven `pesoKg`, `taraKg`, `estable`, `negativo`, `fueraDeRango`,
`tipoPeso` (`neto` o `bruto`) y `teclaAD`. Cuando no hay lectura vigente, estos
campos son `null`, sin sustituirlos por cero.

`puedeConfirmar` sólo es `true` con una lectura vigente, una conexión activa,
peso estable y dentro de rango. AD no confirma por sí sola ni evita estos
controles. El método del servicio `requireConfirmableReading(id)` vuelve a
validar el estado actual y devuelve la lectura apta, o lanza un error con
`statusCode: 409` (404 para una balanza inexistente). Los tickets invocan esta
validación al confirmar, sin confiar en pesos ni flags enviados por el navegador.

## API REST

Las dos rutas requieren la autenticación JWT existente de Regomax, por cookie
`token` o encabezado Bearer, y el permiso `balanzas:operate` o rol administrador.
**El token del agente no autentica consultas REST.**
Todas las respuestas de estado llevan `Cache-Control: no-store`.

`GET /api/balanzas` devuelve un array con todas las balanzas autorizadas,
incluso las que nunca transmitieron. Cada entrada incluye `balanzaId`,
`connected`, `fresh`, `trama`, `timestamp`, `receivedAt`, los campos interpretados
del protocolo y `puedeConfirmar`.

`GET /api/balanzas/:id/peso` devuelve HTTP 200 cuando hay una lectura reciente:

```json
{
  "balanzaId": "BALANZA-01",
  "connected": true,
  "fresh": true,
  "pesoKg": 980,
  "taraKg": 0,
  "estable": true,
  "negativo": false,
  "fueraDeRango": false,
  "tipoPeso": "bruto",
  "teclaAD": false,
  "puedeConfirmar": true,
  "trama": "\u000210 000980000000",
  "timestamp": "2026-12-26T15:32:04.739Z",
  "receivedAt": "2026-12-26T15:32:04.800Z"
}
```

Devuelve 404 para identificadores no autorizados y 503 si nunca llegó una lectura
o ya venció. En el 503 se incluyen el estado y un mensaje; `trama`, peso, tara
y los estados del protocolo son `null`, y `puedeConfirmar` es `false`.
El listado también oculta las tramas vencidas. `timestamp` y `receivedAt` pueden
conservar las fechas de la última lectura como diagnóstico, sin presentarla
como actual. Antes de la primera lectura, ambas fechas son `null`.

Para consultar usando un JWT de usuario válido, cargarlo temporalmente en la
terminal (sin escribir su valor literal en el historial):

```bash
read -r -s -p 'JWT de usuario Regomax: ' REGOMAX_USER_JWT
export REGOMAX_USER_JWT
curl -i --header "Authorization: Bearer ${REGOMAX_USER_JWT}" \
  https://deb.regomax.com/api/balanzas
curl -i --header "Authorization: Bearer ${REGOMAX_USER_JWT}" \
  https://deb.regomax.com/api/balanzas/BALANZA-01/peso
unset REGOMAX_USER_JWT
```

Para comprobar la instalación física, después de un despliegue autorizado y con
la balanza transmitiendo, verificar HTTP 200, `connected: true`, `fresh: true`,
fechas actuales y `trama` real. Tras cinco segundos sin nuevas lecturas, la
consulta individual debe dar 503 aunque el WebSocket continúe conectado.

## Vista preliminar de balanzas

La vista `/balanzas` está disponible desde **Inicio → Producción → Balanzas**
para usuarios con permiso `balanzas:operate` o administradores, e incluye un
enlace para volver al inicio. Abre
un WebSocket en `/api/balanzas/live`, en el mismo servidor y puerto, usando la
cookie JWT de sesión. Recibe un estado inicial y actualizaciones enviadas por el
backend al aceptar lecturas, detectar desconexiones o vencer datos. Muestra cada
identificador, conexión, vigencia, trama y fechas en hora argentina. Los
caracteres de control de la trama se muestran escapados (STX como `\u0002`).
El peso principal y la tara se muestran en kg; también se indican tipo de peso,
equilibrio, rango, signo, tecla AD y si la lectura permite confirmar. Los valores
de peso y tara se ocultan al vencer. Debajo aparecen los tickets de los vehículos
para los usuarios autorizados de Balanzas.

La vista no realiza polling REST ni envía lecturas mediante POST. Las lecturas
vencidas también se ocultan mediante un reloj local. Ante cortes de red se
retiran las lecturas y se reconecta con espera creciente de uno a treinta
segundos. Al ocultar la pestaña se cierra la conexión de consulta; al volver se
abre otra con un estado inicial actualizado.

El WebSocket de consulta valida el JWT con el middleware existente, exige el
permiso `balanzas:operate` o rol administrador y un origen del mismo host o
incluido en `CORS_ORIGIN`. Es de sólo lectura y se cierra
al detectar el vencimiento del JWT. El secreto del agente no autentica esta
conexión y nunca se envía al navegador. `/api/balanzas` conserva su contrato
WebSocket para el agente y la API REST sigue disponible para consultas manuales.

## Tickets: pesaje inicial y final

Antes de usar esta funcionalidad, ejecutar en MySQL el script
`src/scripts/balanza_pesajes_table.sql`, después de tener creada la tabla
`ingresos_egresos`. No hay migraciones automáticas al arrancar ni cambios de
variables de entorno. Este cambio agrega persistencia únicamente para los dos
pesajes que un operador confirma; las lecturas continuas siguen en memoria.

Cada ingreso de **NFU, CNFU, Logística, Basura o Acero**, con estado
`INGRESADO`, aparece como **Ticket #<id del ingreso>**. Mientras esté
`EN_ESPERA` no aparece: primero hay que usar **Dar ingreso** en el listado de
ingresos. Proveedor, Visita y Personal quedan excluidos. La lista se deriva del
ingreso existente, por lo que no se crean tickets duplicados ni hace falta una
carga retroactiva para vehículos ya ingresados.

1. Con el vehículo físicamente sobre la única balanza configurada, esperar una
   lectura apta y usar **Pesar** para registrar el pesaje de entrada. La balanza
   se toma automáticamente; no hay un selector en la vista.
2. El ticket pasa a **Pendiente final**. El peso inicial queda guardado.
3. Al terminar la carga o descarga, volver a la balanza y usar **Confirmar
   pesaje final** en el mismo ticket. La lectura debe ser posterior a la inicial.
4. El ticket pasa a **Completado** y se muestran ambos pesos y su diferencia.

Se muestran los pesos brutos para comparar el vehículo al inicio y al final.
Si el dispositivo transmite peso neto, el bruto se obtiene sumando la tara; se
conservan también el peso original, la tara y el tipo enviado por el equipo.
La diferencia es el valor absoluto entre ambos brutos; no determina por sí sola
si se trató de una carga o descarga.

La interfaz permite filtrar por **Patente**, **Empresa** y estado (pendientes,
completados o todos los vehículos), con los botones **Filtrar** y **Limpiar**.
Patente y empresa se buscan parcialmente y se pueden combinar; ambos filtros
se aplican en MySQL antes del conteo y la paginación. Se conservan en la URL,
al cambiar de página, cantidad por página y al volver atrás. La vista usa
páginas numeradas, primera/anterior/siguiente/última y un selector de 10, 25,
50 o 100 registros por página (25 por defecto), como los demás listados.
La página, cantidad y filtro se conservan en la URL al recargar o volver atrás.
El listado muestra **Vehículo / ingreso**, la **Patente** destacada a su derecha
y los pesos brutos inicial y final. Sólo la columna **Estado** muestra
**Pesaje entrada** en rojo y **Pesaje salida** en amarillo; el botón **Pesar**
conserva su color azul. Las etapas internas
siguen siendo `INICIAL` y `FINAL`, para conservar los registros existentes.
Al confirmar se guardan balanza, trama original, peso, tara,
tipo de peso, timestamp de origen, recepción, fecha de confirmación y usuario.
No hay edición ni sobrescritura de pesajes desde esta vista.

## Ingreso automático de NFU y CNFU desde balanza

En el formulario de ingreso se elige **NFU** o **CNFU** como motivos separados.
Ambos utilizan los mismos campos: cliente/empresa, tipo de neumático, patente y
datos de la persona. El identificador del cliente y el tipo elegido quedan
guardados en `ingresos_egresos.cliente_nfu_id` y `nfu_tipo`. La categoría del
material se toma del motivo; nunca se deduce ni se reemplaza por una categoría
enviada desde el navegador al pesar.

Confirmar el pesaje de entrada no suma material. Al confirmar el de salida,
se calcula la diferencia absoluta entre los dos pesos brutos del servidor
(incluida la reconstrucción `neto + tara` cuando corresponde). Esa diferencia se
inserta en la tabla `nfu` que ya utiliza el registro manual y alimenta sus
listados, filtros y acumulados. Se conserva `categoria = NFU` o `categoria = CNFU`
según el ingreso, junto con cliente, tipo y responsable del pesaje de salida.
La fecha corresponde al día del ingreso en Argentina. Ejemplo: entrada 980 kg,
salida 960 kg, motivo CNFU: se registran **20 kg de CNFU**. La diferencia cero
completa el pesaje sin insertar un movimiento de material de cero kilos.

El pesaje de salida y el registro de material se escriben en la misma
transacción y conexión. Si falla cualquiera, se revierten ambos. Cada registro
automático incluye `nfu.ingreso_balanza_id`, con un índice único para impedir
duplicados por ingreso. La pantalla confirma cuántos kg se sumaron y su categoría;
el listado NFU identifica el origen como **Registrado por balanza**. Logística,
Basura y Acero no generan ingresos de NFU/CNFU.

Para una base existente ejecutar **una sola vez**
`src/scripts/balanza_nfu_integracion.sql`, después de crear `balanza_pesajes`.
El script agrega los datos del cliente/tipo al ingreso y el vínculo único a
`nfu`. En una base nueva creada con `ingresos_egresos_table.sql` actualizado,
omitir el primer `ALTER TABLE` porque esas dos columnas ya existen.

Si aparece el error 1267 **Illegal mix of collations**, detener la ejecución y
retomar únicamente el `UPDATE` final del script actualizado. La recuperación de
clientes ahora agrupa y compara ambos nombres con `utf8mb4_unicode_ci`, sin
cambiar la collation de las tablas. Los `ALTER TABLE` anteriores pueden haber
quedado aplicados y no deben repetirse sin verificar las columnas existentes.

Los registros históricos de NFU y sus cantidades permanecen intactos; no se
reprocesan pesajes ya finalizados. El script sólo recupera el cliente de ingresos
antiguos cuando el nombre de empresa identifica exactamente un único cliente.
Si un ingreso pendiente conserva el motivo antiguo **CNFU/NFU**, hay que
editarlo para seleccionar NFU o CNFU y completar el tipo antes de confirmar la
salida. No se adivina la clasificación ni el cliente cuando hay ambigüedad.

La carga manual anterior se conserva para operaciones independientes y datos
históricos; no se debe volver a cargar manualmente el mismo material que ya
registró la balanza. Los reintentos del mismo pesaje no vuelven a sumar kilos.

Las pruebas agregadas cubren ambas categorías, origen del peso y del cliente,
conversión de tara, diferencia cero, duplicados, uso de la misma conexión,
reversión de la transacción y fechas argentinas. No fueron ejecutadas:

```bash
node --test tests/nfuService.test.js tests/nfuBalanzaRepository.test.js tests/balanzaTicketService.test.js tests/ingresoService.test.js tests/ingresoEgreso.test.js tests/ingresoLogistica.test.js
```

El servicio bloquea el ingreso y consulta los pesajes dentro de una transacción.
Una restricción única `(ingreso_id, etapa)` respalda la protección contra
duplicados. La lectura se valida **después** de esperar los bloqueos de MySQL;
debe seguir vigente, conectada, estable y dentro de rango. Las retransmisiones
con un timestamp nuevo se aceptan si desde la lectura visualizada no cambiaron
el peso, la tara, el tipo de peso, el signo, el equilibrio ni el rango. Así se
puede confirmar un peso constante, incluido cero, aunque lleguen nuevos mensajes
mientras se guarda. AD y los terminadores de trama no cuentan como cambios de
medición. Se persiste la lectura válida más reciente con sus timestamps reales.
Si cambió la medición o su estado, incluso si luego volvió al valor anterior,
se pide revisar y volver a confirmar. Sólo se conserva el inicio del valor/estado
actual en memoria, sin acumular lecturas. El timestamp visualizado tampoco puede
ser posterior a la última lectura recibida.
No se permite un final sin inicial ni pesar un vehículo ya egresado.

El egreso conserva su funcionamiento existente: no se crea automáticamente por
el pesaje final ni se bloquea desde este módulo. Un vehículo egresado sin ambos
pesajes aparece en **Todos los ingresados** como **Egresado sin completar** y ya
no permite confirmar pesos. Los datos identificatorios del ticket provienen
del ingreso vinculado.

Las operaciones requieren sesión y el permiso propio `balanzas:operate`
(o rol administrador). El WebSocket envía `tickets_changed` sólo a esos usuarios
cuando cambia un ingreso o se confirma un pesaje; la lista se consulta al recibir
ese aviso, al cambiar el filtro/página o después de una acción, **sin polling**.
No se consulta MySQL por cada lectura de la balanza.

El permiso se asigna desde **Usuarios → Permisos → BALANZAS → Operar balanza y
confirmar pesajes**, al crear o editar el usuario. Es independiente de
`ingresos:create`: permite acceder a la pantalla de Balanzas, sus lecturas y
tickets y confirmar ambos pesajes, sin habilitar la gestión de ingresos. Los
enlaces al listado y detalle del ingreso sólo aparecen si el usuario además
tiene el permiso de Ingresos. El menú de inicio oculta Balanzas a usuarios no
autorizados y la ruta directa, las API y el handshake del navegador devuelven
403 si falta el permiso.

No hace falta una migración SQL para este permiso: se guarda en el JSON de
permisos existente. No se concede automáticamente a quienes ya tienen permiso
de Ingresos. Después de asignarlo, cerrar y volver a iniciar sesión para que el
JWT incorpore el cambio. El agente conserva su autenticación con `REGOMAX_TOKEN`.

- `GET /api/balanzas/tickets?estado=pendientes&page=1&limit=25&patente=AB123&empresa=Empresa`: lista paginada con filtros opcionales por patente y empresa.
- `POST /api/balanzas/tickets/:ingresoId/pesajes`: confirma una etapa; el body
  contiene `etapa` (`INICIAL`/`FINAL`), `balanzaId` y `timestamp` de la lectura
  visualizada. El servidor toma el peso real de la balanza y el responsable del
  usuario autenticado. El POST registra una acción del operador; la recepción y
  visualización del peso continúan por WebSocket.

Las pruebas nuevas se pueden ejecutar manualmente con:

```bash
node --test tests/balanzaPermissions.test.js tests/balanzaTicketService.test.js tests/balanzaTicketRepository.test.js tests/balanzaTicketRoutes.test.js tests/balanzaWebSocket.test.js
```

No fueron ejecutadas por el asistente. Cubren motivos admitidos, espera/ingreso,
orden de pesajes, duplicados, lecturas inseguras o cambiadas, permisos, uso de la
misma conexión y avisos WebSocket. La concurrencia real y la migración deben
verificarse contra MySQL antes de usarlo en producción.

## Operación y pruebas

Este MVP requiere **una única instancia/réplica del backend**. La última lectura
se almacena en un Map local al proceso; un reinicio o despliegue la pierde y las
consultas devuelven 503 hasta que el agente se reconecte y envíe datos nuevos.
Múltiples réplicas o procesos pueden mostrar estados distintos. Los pesajes
confirmados se conservan en MySQL; no se agrega Redis ni un historial de las
lecturas continuas.

Se agregaron pruebas con `node:test`, sin ejecutarlas por indicación del usuario:

```bash
node --test tests/morettiW180T.test.js tests/balanzaService.test.js tests/balanzaWebSocket.test.js
# Suite completa, cuando corresponda:
npm test
```

Las pruebas del transporte abren únicamente un puerto local efímero compartido
por HTTP y WebSocket. Usan secretos ficticios y un verificador de JWT simulado
para ejercitar el middleware existente; no cargan el servidor principal, la
base de datos ni el agente físico. Cubren handshake, recepción, actualizaciones,
validación, vencimiento, API protegida, desconexión, reconexión, tamaño máximo
y ping/pong. También cubren el WebSocket de la vista: sesión, origen, estado
inicial, actualizaciones, vencimiento y conexión de sólo lectura. No se desplegó
automáticamente.

Las pruebas unitarias del parser cubren los valores físicamente validados de
980 y 960 kg, cero, tara, máscaras individuales y combinadas, signo, neto/bruto,
AD y tramas inválidas. Las del servicio comprueban que no se permita confirmar
una lectura vencida, desconectada, fuera de rango o fuera de equilibrio.
