// Firma real de tokens: el simulador no la comprueba, asi que se prueba aparte.
import assert from 'node:assert/strict';
import { createSign, createVerify, generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { credencial, usuarioDelToken } from '../supabase/functions/portal/google.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otra = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const seg = () => Math.floor(Date.now() / 1000);
function token({ datos = {}, cabecera = {}, clave = privateKey } = {}) {
  const base = `${b64({ alg: 'RS256', kid: 'k1', ...cabecera })}.${b64({
    aud: 'proy', iss: 'https://securetoken.google.com/proy', sub: 'ana-ñ', iat: seg() - 5, auth_time: seg() - 5, exp: seg() + 60, ...datos })}`;
  return `${base}.${createSign('RSA-SHA256').update(base).sign(clave, 'base64url')}`;
}
const revisa = (t) => usuarioDelToken(t, 'proy', { obtenerClaves: async () => [jwk] });

test('acepta solo tokens firmados por Google, vigentes y de este proyecto', async () => {
  assert.equal(await revisa(token()), 'ana-ñ');
  const [c, , f] = token().split('.');
  const malos = {
    'firmado por otro': token({ clave: otra.privateKey }),
    'contenido cambiado': `${c}.${token({ datos: { sub: 'admin' } }).split('.')[1]}.${f}`,
    'sin firma': `${b64({ alg: 'none' })}.${token().split('.')[1]}.`,
    'otra clave': token({ cabecera: { kid: 'k2' } }),
    vencido: token({ datos: { exp: seg() - 1 } }),
    futuro: token({ datos: { iat: seg() + 600 } }),
    'otro proyecto': token({ datos: { aud: 'otro' } }),
    'otro emisor': token({ datos: { iss: 'https://securetoken.google.com/otro' } }),
    'sin usuario': token({ datos: { sub: '' } }),
    basura: 'a.b.c',
    vacio: undefined,
  };
  for (const [nombre, t] of Object.entries(malos)) assert.equal(await revisa(t), null, nombre);
});

test('pide el permiso a Google con una firma correcta y lo reutiliza', async (t) => {
  let pedidos = 0;
  const web = createServer(async (p, r) => {
    pedidos++;
    const [c, d, f] = new URLSearchParams(Buffer.concat(await p.toArray()).toString()).get('assertion').split('.');
    const valida = createVerify('RSA-SHA256').update(`${c}.${d}`).verify(publicKey, f, 'base64url');
    const datos = JSON.parse(Buffer.from(d, 'base64url'));
    r.end(JSON.stringify({ access_token: valida && datos.iss === 'cuenta@x' ? 'permiso' : 'mal', expires_in: 3600 }));
  });
  await new Promise((listo) => web.listen(0, '127.0.0.1', listo));
  t.after(() => { web.close(); web.closeAllConnections(); });
  const obtener = credencial({
    client_email: 'cuenta@x', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    token_uri: `http://127.0.0.1:${web.address().port}/`,
  });
  assert.equal(await obtener(), 'permiso');
  assert.equal(await obtener(), 'permiso');
  assert.equal(pedidos, 1);
});
