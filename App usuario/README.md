# POSSYS — App web

Frontend de POSSYS: monitoreo biomecánico con la cámara del teléfono, inicio de entrenamiento en las estaciones y paneles por rol. Lo sirve el backend Express (`../backend`) en el mismo origen:

- `http://localhost:3000` en la PC.
- `https://<IP-de-la-PC>:3443` desde el teléfono. El backend genera un certificado local autofirmado porque el navegador del teléfono solo permite la cámara con HTTPS. La primera vez hay que aceptar el aviso del certificado.

## Páginas

| Página | Rol | Contenido |
|---|---|---|
| `login.html` | público | Inicio de sesión y registro en 4 pasos con código de acceso |
| `index.html` | `user` | Inicio (acciones, estadísticas y últimos 7 días reales), Cámara (análisis en vivo), Progreso (score, técnica, historial, logros), Perfil (edición, voz, exportar CSV, documentación del análisis) |
| `trainer.html` | `trainer` | Disponibilidad, solicitudes en turno, alertas en tiempo real, usuarios y su código de registro |
| `admin.html` | `admin` (de gimnasio) | Ranking de entrenadores, **miembros (dar o quitar el rol de entrenador)**, asignaciones y códigos del gimnasio |
| `superadmin.html` | `superadmin` | Gimnasios, entrenadores, usuarios y roles |
| `debug-angulos.html`, `visualizar.html` | herramientas | Herramientas de desarrollo; no forman parte de la app |

## Estructura

```
style/ui.css            Sistema de interfaz compartido (tokens, botones, tarjetas, formularios, modales…)
style/app.css           Estilos propios de index.html (splash, cámara, progreso, documentación)
img/icons.svg           Sprite de iconos SVG (sin emojis). Uso: <svg class="icon"><use href="img/icons.svg#home"/></svg>
img/possyslogo.svg      Logo (figura en sentadilla) · possyslogo2.svg: figura de pie (animación del splash)
src/modules/ui.js       Utilidades compartidas: escape HTML, iconos, toasts, modales, pestañas, formato, catálogo de ejercicios
src/modules/auth.js     Sesión, apiFetch, registro y WebSocket con reconexión
src/modules/biomech.js  Motor biomecánico v3 (idéntico a Estacion/biomech.py)
src/modules/monitor.js  Análisis en vivo con la cámara del teléfono (MediaPipe Pose → biomech.js → alertas)
src/modules/qr_scanner.js  Escáner de QR en el navegador (BarcodeDetector o jsQR)
src/modules/training_flow.js  Comenzar entrenamiento: estación → ejercicio → entrenador/sin supervisión → turno
src/modules/profile.js  Edición de perfil
src/modules/app.js      Inicio, progreso, perfil y documentación (datos de GET /api/sessions)
src/vendor/jsqr.min.js  jsQR 1.4.0 (Apache 2.0)
```

## Flujo de entrenamiento

1. La **estación** muestra un QR, un código de 6 dígitos y la dirección del servidor.
2. En el teléfono, **Comenzar entrenamiento**:
   - escanea el QR con la cámara dentro de la app,
   - o escribe el código,
   - o escanea el QR con la cámara normal del teléfono (abre `index.html?station=…`).
3. Elige el **ejercicio**.
4. Elige un entrenador disponible, envía una solicitud a otro, o entrena sin supervisión (con consentimiento).
5. La estación muestra su nombre; ahí pulsa **Comenzar**. Al terminar, la sesión aparece en Progreso.

## Ejecutar

```powershell
cd ..\backend
npm install
node server.js
```

Al iniciar, la consola muestra la dirección para teléfonos (`Teléfonos (QR de la estación): https://192.168.x.x:3443`). Deja `PUBLIC_URL` vacío en `backend/.env` para que se detecte sola la IP de la red Wi-Fi/Ethernet, ignorando adaptadores virtuales como VirtualBox, Hyper-V, WSL o VPN.
