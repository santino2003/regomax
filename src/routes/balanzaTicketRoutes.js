const express = require('express');
const auth = require('../middleware/auth');
const permissions = require('../middleware/permissions');
const { PERMISSIONS } = require('../config/permissionsConfig');

function createBalanzaTicketRoutes(service) {
    const router = express.Router();
    router.use(auth.verifyToken, permissions.hasPermission(PERMISSIONS.BALANZAS.OPERATE));
    router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    function failure(res, error) {
        const status = error.status || error.statusCode;
        if (!status) console.error('Error en tickets de balanza:', error);
        return res.status(status || 500).json({ success: false,
            error: status ? error.message : 'No se pudo operar el ticket. Intente nuevamente.' });
    }
    router.get('/', async (req, res) => {
        try { res.json({ success: true, ...await service.listar(req.query) }); }
        catch (error) { failure(res, error); }
    });
    router.post('/:id/pesajes', async (req, res) => {
        try { res.status(201).json({ success: true, pesaje: await service.confirmar(req.params.id, req.body, req.user.username) }); }
        catch (error) { failure(res, error); }
    });
    return router;
}

module.exports = { createBalanzaTicketRoutes };
