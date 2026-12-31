// Arranca el servidor en Deno, el motor que usa Supabase, junto a un almacen de
// archivos simulado. Devuelve la funcion que apaga ambos.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';

export const URL_SERVIDOR = 'http://127.0.0.1:8000';
const CLAVE = 'clave-ficticia';

function almacen() {
  const archivos = new Map();
  const permisos = new Map();
  return createServer(async (p, r) => {
    r.setHeader('access-control-allow-origin', '*');
    r.setHeader('access-control-allow-headers', '*');
    r.setHeader('access-control-allow-methods', '*');
    const u = new URL(p.url, 'http://x');
    const ruta = u.pathname.replace('/storage/v1/object/', '');
    const cuerpo = Buffer.concat(await p.toArray());
    const fin = (estado, texto = '') => { r.statusCode = estado; r.end(texto); };
    if (p.method === 'OPTIONS') return fin(204);
    if (p.method === 'POST' && ruta.startsWith('upload/sign/')) {
      if (p.headers.authorization !== `Bearer ${CLAVE}`) return fin(403);
      const token = crypto.randomUUID();
      permisos.set(token, ruta.slice('upload/sign/'.length));
      return fin(200, JSON.stringify({ url: `/object/${ruta}?token=${token}` }));
    }
    if (p.method === 'PUT' && permisos.get(u.searchParams.get('token')) === ruta.slice('upload/sign/'.length)) {
      permisos.delete(u.searchParams.get('token'));
      archivos.set(ruta.slice('upload/sign/'.length), cuerpo);
      return fin(200, '{}');
    }
    const archivo = archivos.get(ruta.replace('public/', ''));
    return p.method === 'GET' && archivo ? fin(200, archivo) : fin(404);
  });
}

export async function arrancaServidor() {
  const web = almacen();
  await new Promise((listo) => web.listen(5998, '127.0.0.1', listo));
  const raiz = new URL('..', import.meta.url);
  const deno = fileURLToPath(new URL('node_modules/.bin/deno', raiz));
  const proceso = spawn(deno, ['run', '--allow-net', '--allow-env', 'supabase/functions/portal/index.ts'], {
    cwd: raiz, stdio: ['ignore', 'ignore', 'inherit'], detached: true,
    env: { ...process.env, SIMULADOR: 'si', SUPABASE_URL: 'http://127.0.0.1:5998', SUPABASE_SECRET_KEYS: JSON.stringify({ default: CLAVE }) },
  });
  const apaga = () => {
    try { process.kill(-proceso.pid); } catch { /* ya termino */ }
    web.close();
    web.closeAllConnections();
  };
  for (let i = 0; i < 100; i++) {
    if (await fetch(URL_SERVIDOR, { method: 'OPTIONS' }).then(() => true, () => false)) return apaga;
    await new Promise((listo) => setTimeout(listo, 100));
  }
  apaga();
  throw new Error('El servidor no arrancó.');
}
