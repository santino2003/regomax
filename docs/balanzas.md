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
`statusCode: 409` (404 para una balanza inexistente). El futuro flujo de pesajes
debe invocarlo al confirmar, sin confiar en datos ni flags del navegador.
Este MVP sigue sin crear registros ni incorporar una acción de confirmación.

## API REST

Las dos rutas requieren la autenticación JWT existente de Regomax, por cookie
`token` o encabezado Bearer. **El token del agente no autentica consultas REST.**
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
para los usuarios autenticados e incluye un enlace para volver al inicio. Abre
un WebSocket en `/api/balanzas/live`, en el mismo servidor y puerto, usando la
cookie JWT de sesión. Recibe un estado inicial y actualizaciones enviadas por el
backend al aceptar lecturas, detectar desconexiones o vencer datos. Muestra cada
identificador, conexión, vigencia, trama y fechas en hora argentina. Los
caracteres de control de la trama se muestran escapados (STX como `\u0002`).
El peso principal y la tara se muestran en kg; también se indican tipo de peso,
equilibrio, rango, signo, tecla AD y si la lectura permite confirmar. Los valores
de peso y tara se ocultan al vencer. Esta vista sigue siendo preliminar y no
incluye una acción para registrar pesajes.

La vista no realiza polling REST ni envía lecturas mediante POST. Las lecturas
vencidas también se ocultan mediante un reloj local. Ante cortes de red se
retiran las lecturas y se reconecta con espera creciente de uno a treinta
segundos. Al ocultar la pestaña se cierra la conexión de consulta; al volver se
abre otra con un estado inicial actualizado.

El WebSocket de consulta valida el JWT con el middleware existente y exige un
origen del mismo host o incluido en `CORS_ORIGIN`. Es de sólo lectura y se cierra
al detectar el vencimiento del JWT. El secreto del agente no autentica esta
conexión y nunca se envía al navegador. `/api/balanzas` conserva su contrato
WebSocket para el agente y la API REST sigue disponible para consultas manuales.

## Operación y pruebas

Este MVP requiere **una única instancia/réplica del backend**. La última lectura
se almacena en un Map local al proceso; un reinicio o despliegue la pierde y las
consultas devuelven 503 hasta que el agente se reconecte y envíe datos nuevos.
Múltiples réplicas o procesos pueden mostrar estados distintos. No se agrega
MySQL, Redis, historial de pesos ni registros de pesajes.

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
