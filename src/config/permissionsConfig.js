/**
 * Configuración de permisos disponibles en la aplicación
 * Este archivo contiene una lista estructurada de todos los permisos posibles
 */

const PERMISSIONS = {
  INGRESOS: {
    CREATE: 'ingresos:create',
  },
  BALANZAS: {
    OPERATE: 'balanzas:operate',
  },
  // Permisos para usuarios
  USERS: {
    VIEW: 'users:view',
    CREATE: 'users:create',
    EDIT: 'users:edit',
    DELETE: 'users:delete',
  },
  
  // Permisos para bolsones
  BOLSONES: {
    VIEW: 'bolsones:view',
    CREATE: 'bolsones:create',
    EDIT: 'bolsones:edit',
    DELETE: 'bolsones:delete',
    EXPORT: 'bolsones:export',
  },
  
  // Permisos para despachos
  DESPACHOS: {
    VIEW: 'despachos:view',
    CREATE: 'despachos:create',
    EDIT: 'despachos:edit',
    EXPORT: 'despachos:export',
  },
  
  // Permisos para partes diarios
  PARTES_DIARIOS: {
    VIEW: 'partes_diarios:view',
    CREATE: 'partes_diarios:create',
    EDIT: 'partes_diarios:edit',
    DELETE: 'partes_diarios:delete',
    APPROVE: 'partes_diarios:approve',
  },
  
  // Permisos para órdenes de venta
  ORDENES: {
    VIEW: 'ordenes:view',
    CREATE: 'ordenes:create',
    EDIT: 'ordenes:edit',
    DELETE: 'ordenes:delete',
    EXPORT: 'ordenes:export',
  },
  
  // Permisos para órdenes de compra
  ORDENES_COMPRA: {
    VIEW: 'ordenes_compra:view',
    CREATE: 'ordenes_compra:create',
    EDIT: 'ordenes_compra:edit',
    DELETE: 'ordenes_compra:delete',
    CHANGE_STATE: 'ordenes_compra:change_state',
    MANAGE_TRANSITIONS: 'ordenes_compra:manage_transitions', // Gestionar permisos de transición de estados
  },

  // Permisos para órdenes de trabajo
  ORDENES_TRABAJO: {
    VIEW: 'ordenes_trabajo:view',
    CREATE: 'ordenes_trabajo:create',
    EDIT: 'ordenes_trabajo:edit',
    DELETE: 'ordenes_trabajo:delete',
  },

  // Permisos para máquinas
  MAQUINAS: {
    VIEW: 'maquinas:view',
    CREATE: 'maquinas:create',
    EDIT: 'maquinas:edit',
    DELETE: 'maquinas:delete',
  },

  // Permisos para fallas
  FALLAS: {
    VIEW: 'fallas:view',
    CREATE: 'fallas:create',
    EDIT: 'fallas:edit',
    DELETE: 'fallas:delete',
  },
  
  // Permisos para productos
  PRODUCTOS: {
    VIEW: 'productos:view',
    CREATE: 'productos:create',
    EDIT: 'productos:edit',
    DELETE: 'productos:delete',
  },
  
  // Permisos para proveedores
  PROVEEDORES: {
    VIEW: 'proveedor:view',
    CREATE: 'proveedor:create',
    EDIT: 'proveedor:edit',
    DELETE: 'proveedor:delete',
  },
  
  // Permisos para clientes NFU
  CLIENTES_NFU: {
    VIEW: 'clientes_nfu:view',
    CREATE: 'clientes_nfu:create',
    EDIT: 'clientes_nfu:edit',
    DELETE: 'clientes_nfu:delete',
  },
  
  // Permisos para familias
  FAMILIAS: {
    VIEW: 'familia:view',
    CREATE: 'familia:create',
    EDIT: 'familia:edit',
    DELETE: 'familia:delete',
  },

  // Permisos para categorias
  CATEGORIAS: {
    VIEW: 'categoria:view',
    CREATE: 'categoria:create',
    EDIT: 'categoria:edit',
    DELETE: 'categoria:delete',
  },
  
  // Permisos para centros de costo
  CENTROS_COSTO: {
    VIEW: 'centro_costo:view',
    CREATE: 'centro_costo:create',
    EDIT: 'centro_costo:edit',
    DELETE: 'centro_costo:delete',
  },
  
  // Permisos para unidades de medida
  UNIDADES_MEDIDA: {
    VIEW: 'unidadMedida:view',
    CREATE: 'unidadMedida:create',
    EDIT: 'unidadMedida:edit',
    DELETE: 'unidadMedida:delete',
  },
  
  // Permisos para almacenes
  ALMACENES: {
    VIEW: 'almacen:view',
    CREATE: 'almacen:create',
    EDIT: 'almacen:edit',
    DELETE: 'almacen:delete',
  },
  
  // Permisos para bienes
  BIENES: {
    VIEW: 'bien:view',
    CREATE: 'bien:create',
    EDIT: 'bien:edit',
    DELETE: 'bien:delete',
  },
  
  // Permisos para días hábiles
  DIAS_HABILES: {
    VIEW: 'dias_habiles:view',
    EDIT: 'dias_habiles:edit',
    DELETE: 'dias_habiles:delete',
  },
  
  // Permisos para reportes
  REPORTES: {
    VIEW: 'reportes:view',
    EXPORT: 'reportes:export',
    VIEW_AR: 'reportes:view_ar', // Cambiado de 'reporteAR:view' a 'reportes:view_ar' para mejor visualización
  },
  
  // Permisos para configuración del sistema
  CONFIGURACION: {
    VIEW: 'configuracion:view',
    EDIT: 'configuracion:edit',
  },

  // Permisos para pagos
  PAGOS: {
    VIEW: 'pagos:view',           // Ver listado y detalle de pagos
    MARK_PAID: 'pagos:mark_paid', // Marcar pagos como pagados
    EDIT: 'pagos:edit',           // Refinanciar / modificar pagos
    EXPORT: 'pagos:export',       // Exportar pagos (Excel, etc.)
    SUMMARY: 'pagos:summary',     // Acceder a APIs de resumen de pagos
  },
};

// Función para obtener un array plano con todos los permisos
const getAllPermissions = () => {
  const result = [];
  Object.values(PERMISSIONS).forEach(category => {
    Object.values(category).forEach(permission => {
      result.push(permission);
    });
  });
  return result;
};

// Función para obtener los permisos agrupados por categoría
const getPermissionsByCategory = () => {
  const result = {};
  Object.keys(PERMISSIONS).forEach(category => {
    result[category] = Object.values(PERMISSIONS[category]);
  });
  return result;
};

// Función para obtener un objeto con todos los permisos en true (para admins)
const getAllPermissionsEnabled = () => {
  const result = {};
  getAllPermissions().forEach(permission => {
    result[permission] = true;
  });
  return result;
};

module.exports = {
  PERMISSIONS,
  getAllPermissions,
  getPermissionsByCategory,
  getAllPermissionsEnabled,
  getAllPermissionsByCategory: getPermissionsByCategory // Añadimos alias para compatibilidad con el controlador
};
