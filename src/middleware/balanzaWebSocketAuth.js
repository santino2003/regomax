const cookieParser = require('cookie-parser');

// El upgrade HTTP no pasa por Express: reutilizar el middleware JWT y sus cookies.
function authenticateBalanzaViewer(req, verifyToken = require('./auth').verifyToken) {
  return new Promise(resolve => {
    req.originalUrl = req.url;
    req.query = {};
    cookieParser()(req, {}, error => {
      if (error) return resolve(null);
      const response = {
        status() { return this; },
        json() { resolve(null); }
      };
      verifyToken(req, response, () => resolve(req.user));
    });
  });
}

module.exports = { authenticateBalanzaViewer };
