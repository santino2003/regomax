const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { PERMISSIONS, getAllPermissions, getPermissionsByCategory, getAllPermissionsEnabled } = require('../src/config/permissionsConfig');

test('Permiso de balanzas: aparece en el catálogo de Usuarios y en los permisos de administrador', () => {
    assert.equal(PERMISSIONS.BALANZAS.OPERATE, 'balanzas:operate');
    assert.deepEqual(getPermissionsByCategory().BALANZAS, ['balanzas:operate']);
    assert.ok(getAllPermissions().includes('balanzas:operate'));
    assert.equal(getAllPermissionsEnabled()['balanzas:operate'], true);
});

test('Permiso de balanzas: el menú exige autorización propia y no hereda la de Ingresos', () => {
    const template = fs.readFileSync(path.join(__dirname, '../views/home.ejs'), 'utf8');
    for (const [user, allowed] of [
        [{ role: 'admin' }, true],
        [{ permissions: { 'balanzas:operate': true } }, true],
        [{ permissions: { 'ingresos:create': true } }, false],
        [{ permissions: {} }, false],
        [{ permissions: { 'balanzas:operate': false } }, false],
        [{ permissions: { 'balanzas:operate': 'true' } }, false]
    ]) {
        const html = ejs.render(template, { username: 'operador', user, accionesRecientes: [] });
        assert.equal(html.includes('href="/balanzas"'), allowed);
    }
});

test('Permiso de balanzas: permite operar tickets sin mostrar enlaces a ingresos no autorizados', () => {
    const template = fs.readFileSync(path.join(__dirname, '../views/balanzas.ejs'), 'utf8');
    for (const puedeVerIngresos of [false, true]) {
        const html = ejs.render(template, { username: 'operador', puedeOperarTickets: true, puedeVerIngresos });
        assert.match(html, /id="balanza-tickets"/);
        assert.equal(html.includes('href="/ingresos/listado"'), puedeVerIngresos);
        assert.ok(html.includes(`data-puede-ver-ingresos="${puedeVerIngresos}"`));
    }
});
