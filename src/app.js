const express = require('express');
const cors = require('cors');
const path = require('path');
const cookieParser = require('cookie-parser');
const { createServer } = require('node:http');
require('dotenv').config();

// Usar siempre la zona de Argentina, aunque el hosting defina otra TZ.
process.env.TZ = 'America/Argentina/Buenos_Aires';

// Configuración de uploads
const { initializeUploadDirs, UPLOADS_BASE_PATH } = require('./config/uploads');

// Inicializar directorios de uploads
initializeUploadDirs();

// Importar rutas y middleware
const authRoutes = require('./routes/authRoutes');
const bolsonRoutes = require('./routes/bolsonRoutes');
const ordenDeVentaRoutes = require('./routes/ordenDeVentaRoutes');
const despachoRoutes = require('./routes/despachoRoutes');
const parteDiarioRoutes = require('./routes/parteDiarioRoutes'); // Importamos las rutas del parte diario
const historialRoutes = require('./routes/historialRoutes');
const reporteRoutes = require('./routes/reporteRoutes'); // Importamos las rutas de reportes
const reporteARRoutes = require('./routes/reporteARRoutes'); // Importamos las rutas del reporte AR
const diasHabilesRoutes = require('./routes/diasHabilesRoutes'); // Importamos las rutas de días hábiles
const viewRoutes = require('./routes/viewRoutes');
const nfuRoutes = require('./routes/nfuRoutes'); // Importamos las rutas de NFU
const permissionErrorHandler = require('./middleware/permissionErrorHandler');
const productoRoutes = require('./routes/api/productoRoutes');
const planificacionRoutes = require('./routes/api/planificacionRoutes'); // Importamos las rutas de planificación
const proveedorRoutes = require('./routes/proveedorRoutes');
const clienteNFURoutes = require('./routes/clienteNFURoutes'); // Importamos las rutas de clientes NFU
const familiaRoutes = require('./routes/familiaRoutes'); // Importamos las rutas de familias
const centroCostoRoutes = require('./routes/centroCostoRoutes'); // Importamos las rutas de centros de costo
const categoriaRoutes = require('./routes/categoriaRoutes'); // Importamos las rutas de categorias
const unidadMedidaRoutes = require('./routes/unidadMedidaRoutes'); // Importamos las rutas de unidades de medida
const almacenRoutes = require('./routes/almacenRoutes'); // Importamos las rutas de almacenes
const bienRoutes = require('./routes/bienRoutes'); // Importamos las rutas de bienes
const kitRoutes = require('./routes/kitRoutes'); // Importamos las rutas de kits
const configAlertasStockRoutes = require('./routes/configAlertasStockRoutes'); // Importamos las rutas de configuración de alertas
const salidaRoutes = require('./routes/salidaRoutes'); // Importamos las rutas de salidas
const ajusteInventarioRoutes = require('./routes/ajusteInventarioRoutes'); // Importamos las rutas de ajustes de inventario
const ordenCompraRoutes = require('./routes/ordenCompraRoutes'); // Importamos las rutas de ordenes de compra
const ordenTrabajoRoutes = require('./routes/ordenTrabajoRoutes'); // Importamos las rutas de ordenes de trabajo
const permisosTransicionesRoutes = require('./routes/permisosTransicionesRoutes'); // Importamos las rutas de permisos de transiciones
const pagoRoutes = require('./routes/pagoRoutes'); // Importamos las rutas de pagos
const maquinaRoutes = require('./routes/maquinaRoutes'); // Importamos las rutas de máquinas
const fallaRoutes = require('./routes/fallaRoutes');
const fallaParadaRoutes = require('./routes/fallaParadaRoutes');
const ingresoRoutes = require('./routes/ingresoRoutes');
const { balanzasConfig } = require('./config/balanzas');
const { createBalanzaService } = require('./services/balanzaService');
const { attachBalanzaWebSocket } = require('./services/balanzaWebSocket');
const { createBalanzaRoutes } = require('./routes/balanzaRoutes');
const { createBalanzaTicketService } = require('./services/balanzaTicketService');
const { createBalanzaTicketRoutes } = require('./routes/balanzaTicketRoutes');
const balanzaTicketEvents = require('./services/balanzaTicketEvents');
const balanzasOptions = balanzasConfig();
const balanzaService = createBalanzaService(balanzasOptions);
const balanzaTicketService = createBalanzaTicketService(balanzaService);
// Crear aplicación Express
const app = express();

// Configurar únicamente con las IP/subredes de los proxies del despliegue.
if (process.env.TRUST_PROXY) {
  app.set('trust proxy', process.env.TRUST_PROXY.split(',').map(value => value.trim()));
}

// Configurar motor de plantillas EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '../views'));

// Configurar middleware
// CORS configurado para permitir credentials desde dominios específicos
const allowedOrigins = (process.env.CORS_ORIGIN || 'http://localhost:3000').split(',').map(origin => origin.trim());
const corsOptions = {
  origin: function(origin, callback) {
    // Permitir requests sin origin (como mobile apps, requests desde el mismo servidor, etc.)
    if (!origin || allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('No permitido por CORS'));
    }
  },
  credentials: true, // Permitir credentials (cookies)
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
};
app.use(cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Servir archivos estáticos desde la carpeta public
app.use(express.static(path.join(__dirname, '../public')));

// Servir archivos estáticos desde la carpeta src/assets
app.use('/assets', express.static(path.join(__dirname, 'assets')));

// Servir archivos subidos desde la carpeta uploads
// Usar UPLOADS_BASE_PATH configurado en uploads.js
app.use('/uploads', express.static(UPLOADS_BASE_PATH));

// Middleware para manejar errores de permisos
app.use(permissionErrorHandler);

// Rutas API
app.use('/api/auth', authRoutes);
app.use('/api/balanzas/tickets', createBalanzaTicketRoutes(balanzaTicketService));
app.use('/api/balanzas', createBalanzaRoutes(balanzaService));
app.use('/api/ingresos', ingresoRoutes);
app.use('/api/personal', require('./routes/personalRoutes'));
app.use('/api/empresas-ingresos', require('./routes/empresaIngresoRoutes'));
app.use('/api/bolsones', bolsonRoutes);
app.use('/api/ordenes', ordenDeVentaRoutes);
app.use('/api/productos', productoRoutes);
app.use('/api/despachos', despachoRoutes);
app.use('/api/partes-diarios', parteDiarioRoutes); // Registramos las rutas del parte diario
app.use('/api/historial', historialRoutes);
app.use('/api/reportes', reporteRoutes); // Registramos las rutas de reportes
app.use('/api/reportear', reporteARRoutes); // Registramos las rutas del reporte AR
app.use('/api/planificacion-produccion', planificacionRoutes); // Registramos las rutas de planificación
app.use('/api/proveedores', proveedorRoutes); // Rutas para gestión de proveedores
app.use('/api/clientes-nfu', clienteNFURoutes); // Rutas para gestión de clientes NFU
app.use('/api/familias', familiaRoutes); // Rutas para gestión de familias
app.use('/api/centros-costo', centroCostoRoutes); // Rutas para gestión de centros de costo
app.use('/api/categorias', categoriaRoutes); // Rutas para gestión de categorias
app.use('/api/unidades-medida', unidadMedidaRoutes); // Rutas para gestión de unidades de medida
app.use('/api/almacenes', almacenRoutes); // Rutas para gestión de almacenes
app.use('/api/bienes', bienRoutes); // Rutas para gestión de bienes
app.use('/api/kits', kitRoutes); // Rutas para gestión de kits
app.use('/api/ordenes-compra', ordenCompraRoutes); // Rutas para gestión de ordenes de compra
app.use('/api/ordenes-trabajo', ordenTrabajoRoutes); // Rutas para gestión de ordenes de trabajo
app.use('/api/permisos-transiciones', permisosTransicionesRoutes); // Rutas para gestión de permisos de transiciones
app.use('/api/maquinas', maquinaRoutes); // Rutas para gestión de máquinas
app.use('/api/fallas', fallaRoutes); // Rutas para gestión de fallas
app.use('/api/fallas-paradas', fallaParadaRoutes); // Rutas para registros de fallas/paradas
app.use('/config-alertas-stock', configAlertasStockRoutes); // Rutas para configuración de alertas

// Montar rutas de salidas - incluye tanto vistas como API
app.use('/', salidaRoutes); // Rutas para salidas de bienes/kits

// Montar rutas de ajustes de inventario - incluye tanto vistas como API
app.use('/', ajusteInventarioRoutes); // Rutas para ajustes de inventario

// Montar rutas de pagos - incluye tanto vistas como API
app.use('/pagos', pagoRoutes); // Rutas para gestión de pagos

// Montar rutas NFU primero - IMPORTANTE: Se montan antes de las rutas de vistas
app.use('/', nfuRoutes);

// Montar rutas de días hábiles - Se monta antes de las rutas de vistas
app.use('/', diasHabilesRoutes);

// Rutas para usuarios (tanto vista como API)
app.use('/users', authRoutes); // Para la vista de gestión de usuarios
app.use('/api/users', authRoutes); // Rutas API para operaciones CRUD de usuarios

// Rutas de vistas - se montan después de las rutas API para evitar conflictos
app.use('/', viewRoutes);

// Manejo de errores global
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    message: 'Error interno del servidor',
    error: err.message
  });
});

// Puerto
const PORT = process.env.PORT || 3000;

// Iniciar servidor
const server = createServer(app);
attachBalanzaWebSocket(server, balanzaService, balanzasOptions, { origins: allowedOrigins, ticketEvents: balanzaTicketEvents });
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Servidor corriendo en puerto ${PORT}`);
});
