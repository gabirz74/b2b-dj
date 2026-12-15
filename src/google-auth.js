'use strict';

// Inicio de sesión con Google para aplicaciones de escritorio: OAuth 2.0 con PKCE y redirección a 127.0.0.1.
// No guarda ningún token: solo toma el nombre y la foto del perfil en el momento de entrar.
const http = require('node:http');
const crypto = require('node:crypto');

const GOOGLE_URLS = {
  authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: 'https://oauth2.googleapis.com/token',
};
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const MAX_PHOTO_BYTES = 300 * 1024;

const base64url = (data) => Buffer.from(data).toString('base64url');

function authError(code) {
  return Object.assign(new Error(code), { code });
}

// Solo se descargan fotos servidas por Google.
function isAllowedPictureUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && /(^|\.)googleusercontent\.com$/.test(url.hostname);
  } catch {
    return false;
  }
}

const decodeJwt = (token) => JSON.parse(Buffer.from(String(token).split('.')[1] || '', 'base64url').toString('utf8'));

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const page = (title, text) => `<!DOCTYPE html><html lang="es"><meta charset="utf-8"><title>B2B DJ</title>
<body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#0b0c10;color:#eef0f4;font:16px system-ui,sans-serif;text-align:center">
<main><h1 style="margin:0 0 8px">${escapeHtml(title)}</h1><p style="margin:0;color:#9aa1b0">${escapeHtml(text)}</p></main></body></html>`;

function createGoogleAuth({ config = {}, openBrowser, urls = GOOGLE_URLS, fetchImpl = fetch, timeoutMs = 180000 }) {
  const available = () => Boolean(config.clientId && config.clientSecret);

  async function downloadPicture(pictureUrl) {
    if (!isAllowedPictureUrl(pictureUrl)) return '';
    try {
      // Google devuelve 96 px por defecto; pedimos más para recortar sin perder calidad.
      const res = await fetchImpl(pictureUrl.replace(/=s\d+(-c)?$/, '=s192-c'));
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !/^image\/(jpeg|png|webp)/.test(type)) return '';
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > MAX_PHOTO_BYTES) return '';
      return `data:${type.split(';')[0]};base64,${bytes.toString('base64')}`;
    } catch {
      return '';
    }
  }

  async function signIn() {
    if (!available()) throw authError('not-configured');
    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const state = base64url(crypto.randomBytes(16));
    const nonce = base64url(crypto.randomBytes(16));

    const server = http.createServer();
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;

    try {
      const code = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(authError('timeout')), timeoutMs);
        server.on('request', (req, res) => {
          const url = new URL(req.url, redirectUri);
          const answer = (status, title, text) => {
            res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(page(title, text));
          };
          if (url.pathname !== '/callback') return answer(404, 'No encontrado', '');
          // Una petición con otro "state" no es nuestra: se ignora sin romper el inicio de sesión.
          if (url.searchParams.get('state') !== state) return answer(400, 'Solicitud no válida', 'Vuelve a B2B DJ e inténtalo de nuevo.');
          clearTimeout(timer);
          if (url.searchParams.get('error')) {
            answer(200, 'Inicio de sesión cancelado', 'Puedes cerrar esta pestaña.');
            return reject(authError(url.searchParams.get('error') === 'access_denied' ? 'cancelled' : 'failed'));
          }
          const received = url.searchParams.get('code');
          if (!received) {
            answer(400, 'Algo ha fallado', 'Vuelve a B2B DJ e inténtalo de nuevo.');
            return reject(authError('failed'));
          }
          answer(200, 'Listo', 'Ya puedes volver a B2B DJ y cerrar esta pestaña.');
          return resolve(received);
        });

        const authUrl = new URL(urls.authUrl);
        authUrl.search = new URLSearchParams({
          client_id: config.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: 'openid profile',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          nonce,
          prompt: 'select_account',
        }).toString();
        Promise.resolve(openBrowser(authUrl.href)).catch(() => { clearTimeout(timer); reject(authError('failed')); });
      });

      const res = await fetchImpl(urls.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        }).toString(),
      });
      if (!res.ok) throw authError('failed');
      // El token llega directamente de Google por una conexión segura, así que no hace falta comprobar su firma.
      const claims = decodeJwt((await res.json()).id_token);
      const valid = claims.aud === config.clientId && ISSUERS.includes(claims.iss)
        && claims.exp * 1000 > Date.now() && claims.nonce === nonce;
      if (!valid) throw authError('failed');
      return { name: String(claims.name || claims.given_name || '').slice(0, 24), photo: claims.picture ? await downloadPicture(claims.picture) : '' };
    } finally {
      server.close();
      server.closeAllConnections?.();
    }
  }

  return { available, signIn };
}

module.exports = { createGoogleAuth, isAllowedPictureUrl, GOOGLE_URLS };
