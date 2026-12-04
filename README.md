# GYM — Mi rutina (PWA)

App para registrar tu rutina de gimnasio: pesos, reps, timer de descanso, historial y progresión. Es una **PWA estática**: sin backend, sin build step, 100% offline después de la primera carga. Todos los datos viven en tu dispositivo (IndexedDB, con fallback a localStorage).

## Estructura del proyecto

```
├── index.html          Shell de la app (una sola página)
├── manifest.json       Manifest PWA (instalable, standalone, portrait, tema oscuro)
├── sw.js               Service worker (cache-first, offline total)
├── css/styles.css      Estilos (mobile-first, modo oscuro)
├── js/
│   ├── db.js           Persistencia: IndexedDB + fallback localStorage
│   ├── data.js         Rutina precargada (3 días)
│   ├── timer.js        Timer de descanso (sobrevive a cambio de app / pantalla apagada)
│   ├── chart.js        Gráfico de línea SVG propio (sin dependencias)
│   ├── sync.js         Sincronización opcional entre dispositivos (Firebase/Firestore)
│   └── app.js          Lógica: ruteo, sesiones, historial, stats, progresión, edición, import/export
├── fonts/              Tipografías Barlow y Barlow Condensed (incluidas para que funcionen offline)
└── icons/              Íconos 192 y 512 px
```

## Probarlo localmente

Necesitás servirlo por HTTP (el service worker no funciona con `file://`). Con Node instalado:

```bash
npx http-server -p 8080 .
```

o con Python:

```bash
python -m http.server 8080
```

y abrí `http://localhost:8080` en el navegador.

## Publicarlo gratis en GitHub Pages

1. Creá un repositorio en GitHub (por ejemplo `gym`), público.
2. Subí **todos** los archivos del proyecto a la raíz del repo:
   ```bash
   git init
   git add .
   git commit -m "App de rutina de gimnasio"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/gym.git
   git push -u origin main
   ```
3. En GitHub: **Settings → Pages → Build and deployment**, en *Source* elegí **Deploy from a branch**, rama `main`, carpeta `/ (root)`. Guardá.
4. En un minuto la app queda en `https://TU_USUARIO.github.io/gym/`.

> Cuando actualices la app, subí también la versión de caché en `sw.js` (cambiá `gym-cache-v1` por `v2`, etc.) para que los celulares descarguen los archivos nuevos.

## Instalarla en Android (Chrome)

1. Abrí la URL de GitHub Pages en Chrome.
2. Menú **⋮** → **"Agregar a pantalla de inicio"** (o el aviso "Instalar app" si aparece).
3. Confirmá. Queda como una app más, a pantalla completa y funcionando sin conexión.
4. Para las notificaciones del timer: **Ajustes → Activar notificaciones del timer** dentro de la app.

## Uso rápido

- **Inicio**: te muestra qué rutina te toca hoy (la que menos hiciste en las últimas 4 semanas; si empatan, la que hace más tiempo no hacés), la semana con los días entrenados y las otras rutinas para elegir. Tocá **Empezar** → se crea la sesión con la fecha de hoy (editable) y se abre el **hub del día**, que te guía por pasos y avanza solo al confirmar cada uno: **a. Abdominales** (elegís cuál hacer hoy del pool y cargás sus series), **b. Entrada en calor** (5 min de correr, con reloj opcional), **c. Ejercicios** (elegís de a uno, lo completás en su pantalla y lo marcás con "✓ Terminé este ejercicio") y **d. Elongación** (al confirmarla, la sesión se guarda sola). La barra de progreso, los pendientes y los hechos siempre a la vista (tocá uno hecho para revisarlo, corregirlo o desmarcarlo). Al terminar todos aparece la elongación —cada estiramiento con su demo animada dentro de la app (o tu propio gif/video si le cargás `media` en el JSON)— y, cuando la marcás (o la saltás), confirmás la sesión. En cada ejercicio podés elegir el **equipo** del día con chips (Barra, Mancuernas, Máquina, Hammer…, o la lista propia del ejercicio) y arriba de las series ves una **tabla con las últimas 4 fechas** del ejercicio: fecha, peso máximo (con barrita y flecha ▲▼ contra la vez anterior), reps por serie y equipo. Si en una fecha cambiaste de equipo (ej. de Barra a Máquina) se marca con 🔄, las filas de otro equipo que el elegido hoy se atenúan, y si hoy cambiás respecto de la última vez te avisa. El botón ⏱ de cada serie arranca el descanso **dentro de la misma pantalla**: una barra que se va llenando con el tiempo restante, botones ±15s/Saltar, y al terminar vibra, suena y te avisa con una notificación. Todo se autoguarda al instante; si cortás antes, "Finalizar ahora" guarda igual.
- **Historial**: ver, editar o borrar sesiones pasadas.
- **Progreso**: arriba, stats del período (este mes / este año / todo): sesiones, series, volumen, **balance entre días** (para ver si hiciste más Día 1 que Día 3 y compensar) y sesiones por mes/año. Abajo, la evolución por ejercicio del peso máximo y del volumen (peso × reps).
- **Rutina**: agregar, borrar, reordenar y editar ejercicios; importar/exportar.
- **Ajustes**: unidad kg/lb (los datos se guardan siempre en kg, cambiar de unidad no rompe nada), descanso por defecto, notificaciones y sincronización en la nube.

## Estética y colores

La app usa un fondo carbón, la tipografía condensada Barlow Condensed para títulos y números, y una paleta que vive entera dentro del naranja:

- **Naranja puro**: solo para lo que se toca o corre (botones, el paso actual, el reloj).
- **Tonos por día y músculo**: cada día de la rutina toma una familia (el primero hacia el rojo, el segundo hacia el amarillo, el tercero hacia lo oscuro, y se repite) y cada grupo muscular un tono de esa familia: fuerte para el primero que aparece en el día y claro para el segundo. Abdominales va en crema. Se ven en las etiquetas de músculo, la barra de avance de la sesión (un tramo por ejercicio), la semana de Inicio y el balance de Progreso.
- **Crema**: para "hecho" y para cuando subiste de peso.

Los colores salen del campo `group` de cada ejercicio, así que si editás la rutina se acomodan solos. Las tipografías son de licencia libre (SIL OFL, ver `fonts/OFL.txt`).

## Sincronización entre dispositivos (opcional, gratis)

Por defecto todo vive en el dispositivo. Si querés el mismo historial en el celu y la compu, la app puede sincronizar contra **Firebase (Firestore)** con tu cuenta de Google. El plan gratuito (Spark) sobra para esto y no se pausa por inactividad. Configuración una sola vez:

1. Entrá a [console.firebase.google.com](https://console.firebase.google.com) y creá un proyecto (podés desactivar Analytics).
2. **Authentication → Sign-in method**: habilitá **Google**. En **Authentication → Settings → Authorized domains** agregá tu dominio de GitHub Pages (`TU_USUARIO.github.io`).
3. **Firestore Database → Crear base de datos** (modo producción). En la pestaña **Reglas** pegá y publicá:
   ```
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{uid}/{document=**} {
         allow read, write: if request.auth != null && request.auth.uid == uid;
       }
     }
   }
   ```
   Así cada usuario solo puede leer/escribir sus propios datos.
4. **Configuración del proyecto (⚙️) → Tus apps → ícono web `</>`**: registrá una app web y copiá el objeto `firebaseConfig` que te muestra.
5. En la app: **Ajustes → ☁️ Sincronización**, pegá el `firebaseConfig`, guardá e iniciá sesión con Google.
6. Repetí el paso 5 en cada dispositivo (misma config, misma cuenta de Google) y listo.

Cómo sincroniza: sigue siendo offline-first — todo se guarda local al instante y se sube cuando hay conexión (al abrir la app, después de cada cambio, o con "Sincronizar ahora"). Si el mismo dato se editó en dos lados, gana la última edición. Los borrados también se propagan.

> **Tip — que la config no se pierda**: pegando tu objeto `firebaseConfig` en la constante `BUILTIN_CFG` de `js/sync.js`, la configuración queda grabada en la app y sobrevive a borrar cookies/datos del sitio (solo hay que volver a iniciar sesión con Google). Es seguro aunque el repo sea público: el `firebaseConfig` no es un secreto — identifica al proyecto, y la protección real son las reglas de Firestore y el login. Como refuerzo opcional, en Google Cloud (APIs y servicios → Credenciales) podés restringir la API key a tu dominio `TU_USUARIO.github.io/*`.

## App del reloj (Wear OS)

En `wear/` hay una app aparte para relojes con Wear OS (Galaxy Watch4 en adelante). Por ahora es el **timer de descanso**; la carga de peso y repeticiones desde el reloj llega con la sincronización.

- **Recientes**: la lista guarda las duraciones usadas, con la última arriba. "Nuevo" permite elegir minutos y segundos con el bisel.
- **Vibración**: un toque suave por segundo en los últimos 5 segundos y uno fuerte al llegar a cero, aunque la pantalla esté apagada.
- **Muñeca**: el timer queda como pantalla activa, así que se ve al girar la muñeca; además deja un indicador en la esfera para volver a él.

GitHub compila el instalable en cada cambio y lo publica en [Releases, bajo `reloj-latest`](https://github.com/nicobaldelli/gym-rutina/releases/tag/reloj-latest). No está en la tienda: se instala a mano (opciones de desarrollador del reloj) o se prueba en el emulador de Wear OS de Android Studio arrastrando el `.apk` a la ventana del emulador. El emulador sirve para ver las pantallas y el flujo; la vibración y el giro de muñeca solo se pueden probar en el reloj.

La firma usa una llave de desarrollo guardada en el repo (`wear/keystore/`), para que cada compilación se pueda instalar encima de la anterior. Antes de publicar en una tienda hay que reemplazarla por una llave privada.

## Esquema JSON para importar la rutina

Desde **Rutina → Importar rutina (JSON)**. El archivo se valida y se muestra una vista previa antes de reemplazar la rutina actual (el historial no se toca).

Campos obligatorios: `days` (lista), y en cada día `name` y `exercises` (lista con al menos un ejercicio con `name`). Todo lo demás es opcional y toma valores por defecto. `absPool` (lista opcional al nivel raíz) define los abdominales elegibles al empezar cada día: `{ "name", "type", "sets", "repsTarget", "url" }`; si falta, se usa el pool estándar.

| Campo | Tipo | Default | Descripción |
|---|---|---|---|
| `days[].id` | string | autogenerado | Identificador del día |
| `days[].name` | string | **obligatorio** | Nombre del día |
| `days[].exercises[].name` | string | **obligatorio** | Nombre del ejercicio |
| `days[].exercises[].group` | string | `""` | Grupo muscular |
| `days[].exercises[].grip` | string | `""` | Agarre |
| `days[].exercises[].sets` | entero 1-20 | `3` | Series objetivo |
| `days[].exercises[].repsTarget` | string | `"8-12"` | Reps (o segundos) objetivo, texto libre |
| `days[].exercises[].type` | `"reps"` \| `"time"` | `"reps"` | `"time"` para ejercicios por segundos (ej. plancha) |
| `days[].exercises[].restSec` | número 5-3600 | `100` | Descanso sugerido en segundos |
| `days[].exercises[].url` | string | `""` | Link de demo |
| `days[].exercises[].variants` | lista de strings | `[]` | Equipos/variantes a elegir en la sesión (ej. `["Barra","Mancuernas"]`); vacío usa la lista estándar |
| `days[].stretches[]` | lista | `[]` | Elongación (solo lectura): `{ "name", "url", "media" }` — `media` es una URL opcional de gif/mp4/webm que se muestra dentro de la app; sin `media`, la app muestra su propia demo animada |

### Ejemplo mínimo

```json
{
  "version": 1,
  "days": [
    {
      "name": "Día 1 - Pecho y Bíceps",
      "exercises": [
        {
          "group": "Pecho",
          "name": "Press plano (barra o mancuernas)",
          "grip": "Prono, ancho apenas mayor a hombros",
          "sets": 4,
          "repsTarget": "6-10",
          "type": "reps",
          "restSec": 100,
          "url": "https://musclewiki.com/exercise/barbell-bench-press"
        },
        {
          "group": "Abdominales",
          "name": "Plancha con peso",
          "sets": 3,
          "repsTarget": "30-60 seg",
          "type": "time"
        }
      ],
      "stretches": [
        { "name": "Pecho en marco de puerta — 30 seg/lado", "url": "https://www.acefitness.org/resources/everyone/blog/5657/5-chest-stretch-variations/" }
      ]
    }
  ]
}
```

> Tip: exportá tu rutina actual con **Exportar rutina (JSON)**, editala afuera y volvé a importarla. El export de historial (JSON/CSV) sirve de backup: los pesos van siempre en kg.

## Notas técnicas

- **Pesos**: se guardan internamente en kg. Al mostrar se redondea a 0,5 kg o 1 lb según la unidad elegida.
- **Timer**: guarda el timestamp de fin en localStorage y recalcula al volver; sobrevive a pantalla apagada, cambio de app y recarga. Vibración + sonido + notificación al terminar (el sonido requiere haber tocado la pantalla antes, limitación de Android).
- **Autosave**: cada cambio en una serie se guarda a los ~300 ms. Si se cierra el navegador a mitad de sesión, la sesión queda "en curso" y se retoma desde Inicio.
- **Sync**: cada sesión lleva un `updatedAt` y la rutina/ajustes un sello de versión; al sincronizar gana el más nuevo de cada lado. Los borrados dejan una marca en la nube para no resucitar en otros dispositivos. El SDK de Firebase se carga solo si configuraste la sincronización; sin conexión la app ni lo intenta.
