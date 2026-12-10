# POSSYS — v1

Sistema de monitoreo biomecánico para entrenamiento de fuerza: una estación física (cámara + Python) o el navegador del teléfono analizan la técnica en vivo con MediaPipe Pose, generan alertas de valgo de rodilla y postura de espalda, y coordinan el flujo completo de entrenamiento (registro por QR/código, selección de entrenador o consentimiento sin supervisión, historial de sesiones).

Esta es la primera versión funcional del proyecto. Actualmente en **fase de pruebas piloto**.

Proyecto desarrollado en equipo para **INNOVATECNM 2026**, donde llegó a la **etapa regional**.

## Mi parte

Hice el **envío de alertas en tiempo real**: cuando el motor detecta valgo de rodilla o mala postura de espalda, la alerta viaja por WebSocket desde la estación o el teléfono al backend, y de ahí al panel del entrenador al momento.

## Estructura

```
backend/        API Express + WebSocket: autenticación, tickets, sesiones, emparejamiento de estaciones, HTTPS local
Estacion/       Cliente Python de la estación física (Tkinter + OpenCV + MediaPipe): biomech.py es el motor de análisis
App usuario/    App web (PWA) para el teléfono: registro, cámara con análisis en vivo, progreso, paneles por rol
database/       Esquema y migraciones de PostgreSQL
dataset/        Patrones de ángulos etiquetados (press de banca, press militar, peso muerto) para calibrar los umbrales del motor
docs/           Documentación técnica: contrato de API (API_v2.md) y metodología del motor v3 (BIOMECANICA_v3.md)
scripts/        Utilidades de mantenimiento (p. ej. reseteo de contraseña)
```

## Motor de análisis

`Estacion/biomech.py` (estación) y `App usuario/src/modules/biomech.js` (teléfono) son puertos 1:1 del mismo motor: FPPA + KASR para valgo de rodilla (cámara frontal), ángulo tronco-tibia calibrado en 3D para postura de espalda (cámara lateral/diagonal), y una máquina de estados con histéresis para las fases de la repetición. La metodología, validación y referencias completas están en [`docs/BIOMECANICA_v3.md`](docs/BIOMECANICA_v3.md).

## Ejecutar

```powershell
cd backend
npm install
node server.js
```

La consola muestra la dirección para el teléfono (HTTPS con certificado local autofirmado). Ver `App usuario/README.md` y `Estacion/README.md` para el detalle de cada parte.

## Estado del proyecto

- ✅ Motor de análisis biomecánico (v3) validado contra video etiquetado.
- ✅ Flujo completo estación ↔ teléfono ↔ backend (QR, código, entrenador/sin supervisión, sesión, historial).
- ✅ Paneles por rol: usuario, entrenador, admin de gimnasio, superadmin.
- 🔄 En pruebas piloto con usuarios reales.
- ⏳ Pendiente: aplicación móvil nativa para el usuario final (hoy es una app web/PWA).
