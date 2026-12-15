# Cambios

## 0.6.0

- **Sincronía:** el botón «Sincronizar mi sonido» retrasa tu música lo que tarda la ida y la vuelta (más un ajuste fino), para que quien sale oiga la mezcla cuadrada cuando el otro entra. Los dos se avisan el estado.
- **BPM y tonalidad:** la app calcula escuchando el tempo y la tonalidad (en Camelot y con su nombre) de tu música y de la de tu amigo, con botones ÷2 y ×2 para corregir el doble o la mitad.
- **Comparación:** diferencia de BPM, cuánto mover el pitch para igualar y si las tonalidades combinan.
- **Minivisor:** una tarjeta flotante siempre encima con todo lo anterior y el botón de sincronía. Se muestra sola al minimizar la app, o siempre, y recuerda dónde la dejas.
- **Atajo global** (⌘⌥Y o Ctrl+Alt+Y) para activar la sincronía sin salir de Rekordbox.
- Herramienta `tools/analyze-file.js` para comparar el análisis con tus canciones y con lo que marca Rekordbox.

## 0.5.0

- Al elegir una foto se abre un recorte: se arrastra y se acerca dentro de un círculo para decidir qué se ve, y funciona igual en la bienvenida y en Ajustes.
- Lo que antes se llamaba «cuenta» ahora es el perfil: bienvenida, ajustes y textos.
- Los ejemplos de la bienvenida son genéricos.

## 0.4.0

- Se quita el inicio de sesión con Google.
- Cuenta local: al abrir la app por primera vez se crea con nombre, nombre de usuario y foto opcional.
- La app te llama por tu nombre; tu amigo te ve por tu nombre de usuario y tu foto.
- Se puede editar el perfil y borrar la cuenta desde Ajustes.

## 0.3.0

- Arreglado: el botón de restablecer ajustes no hacía nada al confirmar. Ahora funciona y no cierra tu sesión ni toca tu nombre o tu foto.
- Inicio de sesión con Google, que rellena tu nombre y tu foto.
- Foto de perfil: súbela, cámbiala o quítala. Se recorta y se reduce sola, y la ve tu amigo.
- Las fotos que llegan de otra persona solo se aceptan si son imágenes incrustadas pequeñas.

## 0.2.0

- Logo, icono y pantalla de inicio animada.
- Interfaz nueva con animaciones en desplegables, paneles, avisos e interruptores.
- Avatares que reaccionan al sonido y barras de calidad de la conexión.
- Ajustes: nombre, sonido al conectar, calidad del audio, ventana siempre encima y búsqueda de versiones.
- Chat y botones para silenciarte o silenciar a tu amigo.
- Las salidas que podrían devolver el audio (cable virtual, dispositivo agregado de Rekordbox) se silencian solas.

## 0.1.0

- Primera versión: sala con código, audio en estéreo entre dos ordenadores, monitor, retraso y búfer.
