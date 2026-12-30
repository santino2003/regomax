const { EventEmitter } = require('node:events');

// Invalidaciones de la lista, nunca una cola de lecturas ni un historial en memoria.
module.exports = new EventEmitter();
