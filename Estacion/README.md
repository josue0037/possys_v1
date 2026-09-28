# Estación POSSYS v2 · PC, cámara frontal y lateral

Revisión 2 · 2026-09-27. El operador inicia sesión como entrenador, admin de gimnasio o superadmin. La estación libre muestra un QR grande y un código de seis dígitos. El usuario lo escanea con la cámara normal del teléfono para abrir la app, elegir ejercicio y entrenador y reservar esta estación. Las dos cámaras permanecen en vivo. Tras guardar o cancelar vuelve a mostrar un QR nuevo.

## Instalación y arranque

Usar Python 3.11 o 3.12 con Tkinter. El entorno antiguo `Expo/Estacion.venv` no se modifica; el entorno local verificado está en `Estacion/.venv`.

```powershell
python -m venv Estacion/.venv
Estacion/.venv/Scripts/python.exe -m pip install -r Estacion/requirements.txt
Estacion/.venv/Scripts/python.exe Estacion/main.py --list
Estacion/.venv/Scripts/python.exe Estacion/main.py --frontal 0 --lateral 1 --api http://localhost:3000 --name "Estación 1"
```

Las fuentes admiten índice USB, cámara virtual, RTSP/HTTP o archivo de video. Deben ser distintas. Para operador superadmin añadir `--gym-id UUID`; admin/trainer heredan su gimnasio. El backend debe tener JWT_SECRET y la base migrada.

La estación muestra bajo el QR la dirección del servidor para comprobar que apunta a la IP correcta. El backend sirve la app a los teléfonos por `https://<IP>:3443` (certificado local autofirmado; se acepta una vez por teléfono) porque el navegador solo permite la cámara con HTTPS. El backend genera y persiste el código de emparejamiento con TTL de diez minutos. El QR abre `/index.html?station=123456`; configurar `PUBLIC_URL` para indicar la URL que puede abrir el teléfono, o dejarla vacía para detectar la primera IPv4 privada del PC y el puerto del backend. No utilizar localhost en PUBLIC_URL cuando el teléfono es otro dispositivo. Ambos equipos deben poder alcanzar ese servidor.

La estación consulta `/api/station/pairing` cada tres segundos; WS `station_updated` acelera la consulta. Una solicitud muestra usuario y "Esperando a que <entrenador> acepte…" y reserva hasta cinco minutos. Un ticket muestra usuario, entrenador (o SIN ENTRENADOR) y ejercicio; **Cancelar** cancela el ticket en el backend y libera la estación. **Comenzar** reclama el ticket y pasa al countdown de quince segundos con **Saltar**. Durante countdown, cancelar libera la reclamación y conserva el ticket esperando en esa misma estación.

El código por sí solo no autoriza acceso: el usuario debe autenticarse y pertenecer al mismo gimnasio. La estación usa token del operador + X-Station-Id. El resultado y sus alertas se atribuyen al usuario/entrenador del ticket, nunca al operador. El registro reutiliza la identidad al reconectar con el mismo operador, gimnasio y nombre. Cambiar --name crea una identidad distinta.

## Comportamiento

- Motor biomecánico v3 (`biomech.py`, idéntico a `App usuario/src/modules/biomech.js`): valgo por FPPA + KASR en la cámara frontal, tronco 3D calibrado en la lateral, una alerta por tipo y repetición. Ver `docs/BIOMECANICA_v3.md`. Usa `models/pose_landmarker_full.task` si existe (más preciso que lite). Validar cambios con `Estacion/tools/validar_videos.py CARPETA`. Una instancia MediaPipe y un hilo por cámara.
- Todos los frames procesados durante monitoreo cuentan, aun sin persona detectada; espera/countdown/pausa no cuentan.
- Debounce de 3 segundos por tipo; tres eventos consecutivos activan pausa. La postura correcta en ambas vistas restablece la racha. Reanudar también restablece la racha.
- Cola persistente para HTTP y sonido; un solo motor TTS. Lock para métricas y estadísticas. Tk se actualiza solo desde su hilo principal.
- WebSocket deriva ws/wss de --api, consume eventos y reconecta con backoff; polling cada 3 segundos mantiene el flujo.
- Sin entrenador: alertas locales y score, sin envío a entrenador. Sesiones on_duty y unsupervised no penalizan ratings.
- Si falla guardar, el resultado queda en memoria y se ofrece **Reintentar guardado**. La estación no inicia otro usuario ni cierra sesión hasta guardarlo. Reintentar devuelve el mismo ID y no duplica la sesión.
- Logout vuelve al login mediante un loop; no hay recursión. Durante countdown se libera el ticket antes de cerrar.

## Verificación

Secuencia operativa: **login → QR y código libres → teléfono escanea → reserva/solicitud → confirmación del usuario → claim → countdown (15 s o Saltar) → monitoreo dual → guardar → QR nuevo**. Salir de la cuenta vuelve al login mediante el loop principal. El botón Saltar adelanta el monitoreo y no omite el guardado al terminar.

El schema limpio se genera desde las migraciones; no usar el dump baseline como instalador. Para una base vacía ya creada:

```powershell
node scripts/build-schema.js
psql -X -v ON_ERROR_STOP=1 -d BASE_VACIA -f database/schema.sql
```

El generador elimina `SET transaction_timeout` del dump para no exigir PostgreSQL 17. No ejecutar la instalación limpia sobre una base con datos; para ella se usa el historial de migraciones.

```powershell
Estacion/.venv/Scripts/python.exe -m py_compile Estacion/main.py Estacion/backend_client.py Estacion/session.py
Estacion/.venv/Scripts/python.exe -m unittest discover -s Estacion/tests -v
node scripts/run-smoke.js --station
```

El smoke crea una base aislada con cuentas efímeras; no usa ni cambia cuentas reales. Verifica HTTP/WS desde Node y desde el cliente Python. Las pruebas Tk necesitan cargar Tcl fuera del sandbox restrictivo de Codex. Las pruebas duales usan un archivo de video sintético; el recorrido físico con dos cámaras requiere conectar ambas.

## Probar con videos en lugar de cámaras

`--frontal` y `--lateral` aceptan rutas de archivo (mp4, avi, mov…). Con archivos la estación:

- reproduce cada video a su velocidad real (según sus fps), no lo más rápido posible;
- lo repite en bucle al terminar, para que siga habiendo imagen mientras esperas el ticket;
- **rebobina ambos videos al empezar el monitoreo** (después del countdown o de Saltar), así frontal y lateral se analizan sincronizados desde el inicio.

```powershell
Estacion\.venv\Scripts\python.exe Estacion\main.py --frontal C:\videos\frontal.mp4 --lateral C:\videos\lateral.mp4 --api http://localhost:3000 --name "Estación 1"
```

O doble clic en `Probar_Estacion_Videos.bat` y arrastra los dos archivos. Prueba: `tests/test_video_files.py`.
