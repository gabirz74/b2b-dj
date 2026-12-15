# B2B DJ

Back-to-back online entre dos DJs. Cada uno pincha con su Rekordbox y la app envía el audio al otro, directo entre los dos ordenadores.

## Qué hace (versión 0.6)

- Sala con código de 8 caracteres; entran dos personas.
- Audio en estéreo con Opus, sin procesar (sin cancelación de eco ni compresión de voz).
- Volumen de tu amigo y monitor de tu propia música.
- Retraso estimado, ping, cortes, calidad de la conexión y ajuste del búfer.
- Perfil con nombre, nombre de usuario y foto opcional.
- Chat, silenciarte o silenciar a tu amigo y sonido al conectar.
- Calidad del audio (alta, normal o ahorro) y ventana siempre encima.
- Aviso de versiones nuevas.
- BPM y tonalidad de las dos músicas, comparación para mezclar y minivisor flotante.
- Sincronía: oír tu música con el mismo retraso que la de tu amigo.

Todavía no: grabación de la sesión.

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

## Sincronía: por qué hace falta

Por internet el audio tarda un poco en llegar. Cuando A pincha y B mete su tema encima, en casa de B suena cuadrado,
pero a A le llega el tema de B con la ida y la vuelta de retraso y lo oye descuadrado.

La solución es que **quien sale** (A) oiga su propia música con ese mismo retraso. Para eso:

1. Quien sale pulsa **Sincronizar mi sonido** (o usa el minivisor o el atajo). Quien entra no lo activa.
2. Su música tiene que sonar **solo por la app**: monitor arriba y los altavoces conectados al ordenador, no a la mesa.
   Si suena también directa por la mesa se oiría dos veces. Rekordbox sigue enviando a los cascos el CUE.
3. Si aun así notas un pequeño desfase, mueve el **Ajuste fino**.

El retraso se calcula con la red y los búferes de los dos lados. Es una estimación: el ajuste fino sirve para afinarla.

## BPM y tonalidad

Se calculan escuchando la música (no leen Rekordbox), así que pueden tardar unos segundos tras cada canción y
confundir el doble o la mitad del tempo: para eso están ÷2 y ×2. La tonalidad se muestra en notación Camelot, como Rekordbox.
En pruebas con música sintética acierta el tempo con menos de 0,4 BPM y la tonalidad en todos los casos; con canciones
reales puede fallar más. Para comparar con tus canciones y lo que marca Rekordbox:

```bash
npx electron tools/analyze-file.js "ruta/cancion1.mp3" "ruta/cancion2.flac"
```

## Minivisor

Una tarjeta pequeña y siempre encima con los BPM, la tonalidad, la diferencia de pitch y el botón de sincronía.
En Ajustes eliges si se muestra nunca, al minimizar la app o siempre. Se arrastra y recuerda su posición.

## Perfil

La primera vez que abres la app te pide crear tu perfil:

- **Nombre:** así te llama la app. Tu amigo no lo ve.
- **Nombre de usuario:** lo que ve tu amigo, de 3 a 20 letras, números, punto, guion o guion bajo.
- **Foto de perfil:** opcional. Al elegirla puedes moverla y acercarla dentro de un círculo.

El perfil se guarda solo en tu ordenador. No hay contraseña ni servidor, así que el nombre de usuario
no es único en el mundo y no está verificado: es lo que cada uno escribe. Puedes cambiarlo todo o borrar
el perfil desde Ajustes.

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
