// Copia de seguridad de Firestore. Sin dependencias; pensado para Google Cloud Shell.
//
//   node respaldo.js --proyecto=ID                                   guarda la copia (solo lee)
//   node respaldo.js --proyecto=ID --restaurar=ARCHIVO               solo informa, no escribe
//   node respaldo.js --proyecto=ID --restaurar=ARCHIVO --aplicar     escribe la copia
//
// Restaurar repone los documentos de la copia, pero no borra los creados despues.
// El archivo contiene datos personales y contrasenas: guardalo en un lugar privado.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const RAIZ = 'artifacts/funetec-lms/public/data';
const opcion = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
const proyecto = opcion('proyecto');
const archivo = opcion('restaurar');
if (!/^[a-z0-9-]+$/.test(proyecto ?? '')) { console.error('Indica el proyecto: --proyecto=ID'); process.exit(1); }

// Un proyecto "demo-" no existe en Firebase: solo se usa con el simulador.
const demo = proyecto.startsWith('demo-');
const token = demo ? 'owner' : execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
const base = `projects/${proyecto}/databases/(default)/documents`;
const servidor = demo ? 'http://127.0.0.1:8080/v1/' : 'https://firestore.googleapis.com/v1/';

async function pide(ruta, cuerpo) {
  const r = await fetch(servidor + ruta, {
    method: cuerpo ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: cuerpo && JSON.stringify(cuerpo),
  });
  const datos = await r.json();
  if (!r.ok) throw new Error(`Firestore respondió ${r.status}: ${datos.error?.message}`);
  return datos;
}

async function paginas(pagina, campo) {
  const todo = [];
  let siguiente = '';
  do {
    const r = await pagina(siguiente);
    todo.push(...(r[campo] ?? []));
    siguiente = r.nextPageToken ?? '';
  } while (siguiente);
  return todo;
}

const muestra = (colecciones) => console.table(Object.fromEntries(
  Object.entries(colecciones).map(([c, docs]) => [c, { documentos: docs.length }])));

async function guardar() {
  const nombres = await paginas((t) => pide(`${base}/${RAIZ}:listCollectionIds`, { pageSize: 100, pageToken: t }), 'collectionIds');
  if (!nombres.includes('users')) throw new Error('No se encontraron los datos del portal. No se guardó nada.');
  const colecciones = {};
  for (const c of nombres.sort()) {
    const docs = await paginas((t) => pide(`${base}/${RAIZ}/${c}?pageSize=300&pageToken=${encodeURIComponent(t)}`), 'documents');
    // Se conserva el formato de Firestore, que distingue numeros, textos y fechas.
    colecciones[c] = docs.map((d) => ({ id: d.name.split('/').pop(), fields: d.fields ?? {} }));
  }
  const fecha = new Date().toISOString();
  const destino = `respaldo-funetec-${fecha.slice(0, 19).replace(/:/g, '-')}.json`;
  writeFileSync(destino, JSON.stringify({ proyecto, fecha, colecciones }), { mode: 0o600, flag: 'wx' });
  muestra(JSON.parse(readFileSync(destino, 'utf8')).colecciones); // releido del archivo
  console.log(`Copia guardada en: ${destino}`);
}

async function restaurar() {
  const copia = JSON.parse(readFileSync(archivo, 'utf8'));
  if (copia.proyecto !== proyecto) throw new Error('La copia es de otro proyecto.');
  muestra(copia.colecciones);
  if (!process.argv.includes('--aplicar')) return console.log(`Copia del ${copia.fecha}. No se escribió nada.`);
  const escrituras = Object.entries(copia.colecciones).flatMap(([c, docs]) =>
    docs.map((d) => ({ update: { name: `${base}/${RAIZ}/${c}/${d.id}`, fields: d.fields } })));
  // Los certificados pueden incluir imagenes: lotes pequenos para no pasar el limite de tamano.
  for (let i = 0; i < escrituras.length; i += 8) await pide(`${base}:commit`, { writes: escrituras.slice(i, i + 8) });
  console.log(`Se restauraron ${escrituras.length} documentos.`);
}

try { await (archivo ? restaurar() : guardar()); } catch (e) { console.error(e.message); process.exitCode = 1; }
