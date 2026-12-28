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

Se conserva la trama original, incluido STX, sin calcular kilogramos ni asumir
posiciones. Una trama de peso cero real se conserva como cualquier otra trama.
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

## API REST

Las dos rutas requieren la autenticación JWT existente de Regomax, por cookie
`token` o encabezado Bearer. **El token del agente no autentica consultas REST.**
Todas las respuestas de estado llevan `Cache-Control: no-store`.

`GET /api/balanzas` devuelve un array con todas las balanzas autorizadas,
incluso las que nunca transmitieron. Cada entrada incluye `balanzaId`,
`connected`, `fresh`, `trama`, `timestamp` y `receivedAt`.

`GET /api/balanzas/:id/peso` devuelve HTTP 200 cuando hay una lectura reciente:

```json
{
  "balanzaId": "BALANZA-01",
  "connected": true,
  "fresh": true,
  "trama": "\u000210 000980000000",
  "timestamp": "2026-12-26T15:32:04.739Z",
  "receivedAt": "2026-12-26T15:32:04.800Z"
}
```

Devuelve 404 para identificadores no autorizados y 503 si nunca llegó una lectura
o ya venció. En el 503 se incluyen el estado y un mensaje; `trama` es `null`.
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
La trama no se convierte a kilogramos.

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
node --test tests/balanzaService.test.js tests/balanzaWebSocket.test.js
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
