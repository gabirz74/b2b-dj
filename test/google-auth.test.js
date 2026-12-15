'use strict';

// Un "Google" falso en local comprueba el flujo completo: PKCE, estado, nonce y foto.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const crypto = require('node:crypto');
const { createGoogleAuth, isAllowedPictureUrl } = require('../src/google-auth.js');

const CONFIG = { clientId: 'cliente-123', clientSecret: 'secreto-456' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');

function fakeGoogle({ claims = {} } = {}) {
  const seen = {};
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/auth') {
      Object.assign(seen, Object.fromEntries(url.searchParams));
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', 'codigo-ok');
      back.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { Location: back.href }).end();
    } else if (url.pathname === '/token') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const verifierOk = crypto.createHash('sha256').update(form.get('code_verifier')).digest('base64url') === seen.code_challenge;
        if (form.get('code') !== 'codigo-ok' || !verifierOk || form.get('client_secret') !== CONFIG.clientSecret) {
          return res.writeHead(400).end('{}');
        }
        const payload = { iss: 'https://accounts.google.com', aud: CONFIG.clientId, exp: Math.floor(Date.now() / 1000) + 600, nonce: seen.nonce, name: 'Ana García', picture: 'https://lh3.googleusercontent.com/a/foto=s96-c', ...claims };
        const idToken = `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id_token: idToken }));
      });
    } else {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, base: `http://127.0.0.1:${server.address().port}` })));
}

// Hace de navegador (sigue la redirección a la app) y de red (sirve la foto sin salir a internet).
const browser = async (url) => { await fetch(url); };
const imageFetch = (real) => (target, options) => (String(target).includes('googleusercontent.com')
  ? Promise.resolve(new Response(PNG, { headers: { 'content-type': 'image/png' } }))
  : real(target, options));

test('el inicio de sesión completo devuelve nombre y foto, sin pedir el correo', async () => {
  const google = await fakeGoogle();
  const auth = createGoogleAuth({ config: CONFIG, openBrowser: browser, urls: { authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token` }, fetchImpl: imageFetch(fetch) });
  const profile = await auth.signIn();
  google.server.close();
  assert.strictEqual(profile.name, 'Ana García');
  assert.match(profile.photo, /^data:image\/png;base64,/);
  assert.strictEqual(google.seen.code_challenge_method, 'S256');
  assert.strictEqual(google.seen.scope, 'openid profile');
  assert.ok(google.seen.state && google.seen.nonce);
});

test('rechaza un token de otra aplicación o caducado', async () => {
  for (const claims of [{ aud: 'otra-app' }, { exp: 1 }, { nonce: 'otro' }, { iss: 'https://falso.example' }]) {
    const google = await fakeGoogle({ claims });
    const auth = createGoogleAuth({ config: CONFIG, openBrowser: browser, urls: { authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token` }, fetchImpl: imageFetch(fetch) });
    await assert.rejects(auth.signIn(), { code: 'failed' }, JSON.stringify(claims));
    google.server.close();
  }
});

test('sin configurar, o si el usuario cancela o tarda demasiado', async () => {
  await assert.rejects(createGoogleAuth({ config: {}, openBrowser: browser }).signIn(), { code: 'not-configured' });

  const cancel = createGoogleAuth({ config: CONFIG, urls: { authUrl: 'http://127.0.0.1:9/x', tokenUrl: '' }, openBrowser: async (url) => {
    const params = new URL(url).searchParams;
    await fetch(`${params.get('redirect_uri')}?error=access_denied&state=${params.get('state')}`);
  } });
  await assert.rejects(cancel.signIn(), { code: 'cancelled' });

  const slow = createGoogleAuth({ config: CONFIG, openBrowser: async () => {}, timeoutMs: 150 });
  await assert.rejects(slow.signIn(), { code: 'timeout' });
});

test('ignora peticiones con otro "state" sin romper el inicio de sesión', async () => {
  const google = await fakeGoogle();
  const auth = createGoogleAuth({ config: CONFIG, urls: { authUrl: `${google.base}/auth`, tokenUrl: `${google.base}/token` }, fetchImpl: imageFetch(fetch), openBrowser: async (url) => {
    const redirect = new URL(url).searchParams.get('redirect_uri');
    const stray = await fetch(`${redirect}?code=robado&state=otro`);
    assert.strictEqual(stray.status, 400);
    await fetch(url);
  } });
  assert.strictEqual((await auth.signIn()).name, 'Ana García');
  google.server.close();
});

test('solo se descargan fotos de Google', () => {
  assert.ok(isAllowedPictureUrl('https://lh3.googleusercontent.com/a/x=s96-c'));
  assert.ok(!isAllowedPictureUrl('http://lh3.googleusercontent.com/a/x'));
  assert.ok(!isAllowedPictureUrl('https://googleusercontent.com.evil.example/a'));
  assert.ok(!isAllowedPictureUrl('https://evil.example/googleusercontent.com'));
});
