// Tokens de Google y Firebase con las funciones de cifrado estandar de la web.
const texto = new TextEncoder();
const aB64u = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const jsonDe = (parte) => JSON.parse(new TextDecoder().decode(deB64u(parte)));
const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

const URL_CLAVES = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let claves = { lista: [], vence: 0 };
async function clavesDeGoogle() {
  if (Date.now() < claves.vence) return claves.lista;
  const r = await fetch(URL_CLAVES);
  if (!r.ok) throw new Error(`Claves de Google: ${r.status}`);
  const segundos = Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') ?? '')?.[1] ?? 300);
  claves = { lista: (await r.json()).keys, vence: Date.now() + segundos * 1000 };
  return claves.lista;
}

// Devuelve el ID del usuario, o null si el token no es valido.
export async function usuarioDelToken(token, proyecto, { simulador = false, obtenerClaves = clavesDeGoogle } = {}) {
  const partes = String(token ?? '').split('.');
  if (partes.length !== 3) return null;
  let cabecera, datos, firma;
  try {
    [cabecera, datos, firma] = [jsonDe(partes[0]), jsonDe(partes[1]), deB64u(partes[2])];
  } catch { return null; }
  const ahora = Date.now() / 1000;
  if (datos.aud !== proyecto || datos.iss !== `https://securetoken.google.com/${proyecto}`
    || typeof datos.sub !== 'string' || !datos.sub || datos.sub.length > 128
    || !(datos.exp > ahora) || !(datos.iat <= ahora + 60) || !(datos.auth_time <= ahora + 60)) return null;
  if (simulador) return datos.sub; // el simulador no firma sus tokens
  if (cabecera.alg !== 'RS256') return null;
  const jwk = (await obtenerClaves()).find((k) => k.kid === cabecera.kid);
  if (!jwk) return null;
  const clave = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e }, RS256, false, ['verify']);
  return await crypto.subtle.verify(RS256, clave, firma, texto.encode(`${partes[0]}.${partes[1]}`)) ? datos.sub : null;
}

// Permiso temporal para usar Firestore y Authentication como la cuenta de servicio.
export function credencial(cuenta) {
  let actual = { token: null, vence: 0 };
  return async () => {
    if (Date.now() < actual.vence) return actual.token;
    const iat = Math.floor(Date.now() / 1000);
    const parte = (o) => aB64u(texto.encode(JSON.stringify(o)));
    const aFirmar = `${parte({ alg: 'RS256', typ: 'JWT' })}.${parte({
      iss: cuenta.client_email, aud: cuenta.token_uri, iat, exp: iat + 3600,
      scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/identitytoolkit',
    })}`;
    const der = Uint8Array.from(atob(cuenta.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
    const clave = await crypto.subtle.importKey('pkcs8', der, RS256, false, ['sign']);
    const assertion = `${aFirmar}.${aB64u(await crypto.subtle.sign(RS256, clave, texto.encode(aFirmar)))}`;
    const r = await fetch(cuenta.token_uri, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    if (!r.ok) throw new Error(`Credencial de Google: ${r.status} ${await r.text()}`);
    const { access_token, expires_in } = await r.json();
    actual = { token: access_token, vence: Date.now() + (expires_in - 120) * 1000 };
    return access_token;
  };
}
