// Lo minimo de Firestore que usa el servidor, sobre su API REST. Imita los nombres
// de la libreria oficial: col, doc, get, where, limit, batch y runTransaction.
function codifica(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(codifica) } };
  return { mapValue: { fields: campos(v) } };
}
const campos = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, codifica(v)]));
function decodifica(v) {
  if ('integerValue' in v) return Number(v.integerValue);
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(decodifica);
  if ('mapValue' in v) return objeto(v.mapValue.fields);
  if ('nullValue' in v) return null;
  return Object.values(v)[0]; // texto, booleano, decimal o fecha en texto
}
const objeto = (f = {}) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, decodifica(v)]));

const LETRAS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function idNuevo() {
  let id = '';
  while (id.length < 20) for (const b of crypto.getRandomValues(new Uint8Array(30)))
    if (b < 248 && id.length < 20) id += LETRAS[b % 62];
  return id;
}

export function firestore({ proyecto, raiz, obtenerToken, simulador }) {
  const nombreBase = `projects/${proyecto}/databases/(default)/documents`;
  const url = `${simulador ? `http://${simulador}` : 'https://firestore.googleapis.com'}/v1/${nombreBase}`;

  async function llama(sufijo, cuerpo) {
    const r = await fetch(url + sufijo, {
      method: 'POST',
      headers: { authorization: `Bearer ${await obtenerToken()}`, 'content-type': 'application/json' },
      body: JSON.stringify(cuerpo),
    });
    const datos = await r.json();
    const error = Array.isArray(datos) ? datos.find((d) => d.error)?.error : datos.error;
    if (r.ok && !error) return datos;
    throw Object.assign(new Error(`Firestore ${sufijo}: ${error?.status} ${error?.message}`), { estado: error?.status });
  }

  const foto = (ref, d) => ({
    id: ref.id, ref, exists: !!d, updateTime: d?.updateTime, data: () => (d ? objeto(d.fields) : undefined),
  });
  async function leeVarios(refs, transaction) {
    const r = await llama(':batchGet', { documents: refs.map((x) => x.nombre), transaction });
    const porNombre = new Map(r.filter((x) => x.found).map((x) => [x.found.name, x.found]));
    return refs.map((x) => foto(x, porNombre.get(x.nombre)));
  }
  const documento = (coleccion, id) => {
    const ref = { id, nombre: `${nombreBase}/${raiz}/${coleccion}/${id}` };
    ref.lee = async (tx) => (await leeVarios([ref], tx))[0];
    ref.get = () => ref.lee();
    ref.delete = () => llama(':commit', { writes: [{ delete: ref.nombre }] });
    return ref;
  };
  const consulta = (coleccion, filtros = [], limite) => ({
    where: (campo, _igual, valor) => consulta(coleccion, [...filtros, [campo, valor]], limite),
    limit: (n) => consulta(coleccion, filtros, n),
    get() { return this.lee(); },
    async lee(transaction) {
      const structuredQuery = {
        from: [{ collectionId: coleccion }],
        limit: limite,
        where: filtros.length ? { compositeFilter: { op: 'AND', filters: filtros.map(([fieldPath, v]) =>
          ({ fieldFilter: { field: { fieldPath }, op: 'EQUAL', value: codifica(v) } })) } } : undefined,
      };
      const r = await llama(`/${raiz}:runQuery`, { structuredQuery, transaction });
      const docs = r.filter((x) => x.document)
        .map(({ document: d }) => foto(documento(coleccion, d.name.split('/').pop()), d));
      return { docs, empty: !docs.length, size: docs.length };
    },
  });

  function escrituras() {
    const writes = [];
    return {
      writes,
      create: (ref, d) => { writes.push({ update: { name: ref.nombre, fields: campos(d) }, currentDocument: { exists: false } }); },
      set: (ref, d) => { writes.push({ update: { name: ref.nombre, fields: campos(d) } }); },
      update: (ref, d) => { writes.push({ update: { name: ref.nombre, fields: campos(d) },
        updateMask: { fieldPaths: Object.keys(d) }, currentDocument: { exists: true } }); },
      delete: (ref) => { writes.push({ delete: ref.nombre }); },
    };
  }

  return {
    col: (nombre) => ({ ...consulta(nombre), doc: (id = idNuevo()) => documento(nombre, id) }),
    getAll: (...refs) => leeVarios(refs),
    batch() {
      const lote = escrituras();
      return { ...lote, commit: () => llama(':commit', { writes: lote.writes }) };
    },
    // Repite la operacion completa si otra escritura simultanea la invalida.
    async runTransaction(accion) {
      let anterior;
      for (let intento = 1; ; intento++) {
        const { transaction } = await llama(':beginTransaction',
          { options: { readWrite: anterior ? { retryTransaction: anterior } : {} } });
        const t = escrituras();
        try {
          const resultado = await accion({ ...t, get: (origen) => origen.lee(transaction) });
          await llama(':commit', { writes: t.writes, transaction });
          return resultado;
        } catch (e) {
          if (e.estado !== 'ABORTED') {
            await llama(':rollback', { transaction }).catch(() => {});
            throw e;
          }
          if (intento === 5) throw e;
          anterior = transaction;
          await new Promise((listo) => setTimeout(listo, Math.random() * 100 * 2 ** intento));
        }
      }
    },
  };
}
