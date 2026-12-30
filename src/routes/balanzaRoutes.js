const express = require('express');
const authMiddleware = require('../middleware/auth');
const permissions = require('../middleware/permissions');
const { PERMISSIONS } = require('../config/permissionsConfig');

function createBalanzaRoutes(service) {
  const router = express.Router();
  router.use(authMiddleware.verifyToken, permissions.hasPermission(PERMISSIONS.BALANZAS.OPERATE));
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get('/', (req, res) => res.json(service.list()));
  router.get('/:id/peso', (req, res) => {
    const reading = service.get(req.params.id);
    if (!reading) return res.status(404).json({ message: 'Balanza no encontrada' });
    if (!reading.fresh) return res.status(503).json({ ...reading, message: 'Sin lecturas recientes' });
    return res.json(reading);
  });
  return router;
}

module.exports = { createBalanzaRoutes };
