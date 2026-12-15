# B2B DJ

Back-to-back online entre dos DJs. Cada uno pincha con su Rekordbox y la app envía el audio al otro, directo entre los dos ordenadores.

## Qué hace (versión 0.3)

- Sala con código de 8 caracteres; entran dos personas.
- Audio en estéreo con Opus, sin procesar (sin cancelación de eco ni compresión de voz).
- Volumen de tu amigo y monitor de tu propia música.
- Retraso estimado, ping, cortes, calidad de la conexión y ajuste del búfer.
- Perfil con nombre y foto, que ve tu amigo, e inicio de sesión con Google.
- Chat, silenciarte o silenciar a tu amigo y sonido al conectar.
- Calidad del audio (alta, normal o ahorro) y ventana siempre encima.
- Aviso de versiones nuevas.

Todavía no: BPM, turnos con escucha retrasada ni grabación.

## Antes de abrirla

En cada ordenador, Rekordbox envía su música a un cable virtual (BlackHole en Mac, VB-CABLE en Windows)
con **PC MASTER OUT** activado.

| | Mac | Windows |
|---|---|---|
| Salida de sonido del sistema | BlackHole 2ch | CABLE Input |
| Rekordbox, audio | DDJ-FLX4 | DDJ-FLX4 WASAPI |
| App, "Tu música entra por" | BlackHole 2ch | CABLE Output |
| App, "Lo que oyes sale por" | DDJ-FLX4 | salida del PC (Rekordbox ocupa la FLX4) |
| App, monitor | a cero | subido si los altavoces van al PC |

## Instalar

Descarga la última versión en [Releases](../../releases/latest).

- **Windows:** descomprime `B2B-DJ-Windows.zip` y abre `B2B DJ.exe`. Si sale el aviso de SmartScreen: *Más información* y *Ejecutar de todas formas*.
- **Mac (Apple Silicon):** descomprime `B2B-DJ-Mac.zip` y abre la app. macOS la bloquea por no estar firmada:
  *Ajustes del Sistema → Privacidad y seguridad → Abrir igualmente*. Acepta también el permiso de micrófono: es el que da acceso a BlackHole.

Las apps no están firmadas porque eso cuesta dinero cada año.

## Usarla

Uno pulsa **Crear sala** y pasa el código. El otro lo escribe y pulsa **Entrar**.

## Cuenta de Google

El botón «Continuar con Google» lee tu nombre y tu foto una vez, al entrar. No pide tu correo y no guarda ningún
token. Tu nombre y tu foto se guardan en tu ordenador y solo se envían a tu amigo mientras estáis conectados.
Son datos que cada uno escribe, no están verificados.

Necesita unas credenciales de Google que no están en el repositorio:

1. En [Google Cloud](https://console.cloud.google.com/) crea un proyecto y abre *APIs y servicios → Pantalla de consentimiento de OAuth*.
   Tipo *Externo*, permisos `openid` y `profile`, y publica la aplicación.
2. En *Credenciales → Crear credenciales → ID de cliente de OAuth*, elige *Aplicación de escritorio*.
3. Para probarla en tu ordenador, crea `src/google-config.json` (hay un ejemplo en `src/google-config.example.json`).
   Ese archivo está en `.gitignore`.
4. Para que las versiones publicadas lo incluyan, guarda los datos como secretos del repositorio:
   `gh secret set GOOGLE_CLIENT_ID` y `gh secret set GOOGLE_CLIENT_SECRET`.

Google dice que el secreto de una app de escritorio no es confidencial, pero queda dentro de la app instalada.
Por eso no se sube al repositorio.

## Desarrollo

```bash
npm install
npm start            # abrir la app
npm test             # pruebas; necesitan internet y no usan tus dispositivos de audio
npm run dist:mac     # genera dist/mac-arm64/B2B DJ.app
npm run dist:win     # genera dist/B2B-DJ-Windows.zip
npx electron build/make-icon.js   # regenera build/icon.png desde build/icon.html
```

### Publicar una versión

1. Cambia `version` en `package.json` y añade lo nuevo a `CHANGELOG.md`.
2. Haz commit y sube los cambios.
3. Crea y sube la etiqueta: `git tag v0.3.0 && git push origin v0.3.0`.

GitHub Actions compila Mac y Windows y publica la versión con los dos archivos.

## Privacidad

El servidor de salas es el público y gratuito de PeerJS: solo presenta a los dos ordenadores.
El audio va cifrado y directo entre ellos. No hay servidor de retransmisión, así que en algunas
redes muy restrictivas la conexión puede no establecerse. Si activas la búsqueda de versiones,
la app consulta la API de GitHub al abrir.
