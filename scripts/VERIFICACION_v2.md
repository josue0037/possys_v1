# Verificación Codex · POSSYS v2

## Encargo 3 · Revisión 2 · 2026-09-27

La estación libre muestra QR con URL `/index.html?station=` y seis dígitos; teléfono escanea, se autentica y reserva la estación. Migración 009 persistente, reservas de cinco minutos, códigos de diez minutos, aislamiento por gimnasio/estación, cancelación por operador o usuario y regeneración después de guardar/cancelar. PUBLIC_URL es opcional; sin ella se detecta IPv4 privada y PORT. Contrato R2 en docs/API_v2.md.

Checks finales: 16 pruebas backend; smoke HTTP/WS 297 comprobaciones más 16 del cliente Python real; 12 pruebas de estación. El cliente Python decodifica el PNG y compara la URL completa; usa detector clásico OpenCV y ArUco como alternativa para máscaras que el detector clásico no reconoce. Tk comprueba QR libre, espera de aceptación, confirmación, cancelación, countdown/Saltar, frames, guardado y reintento. El smoke comprueba dos reservas concurrentes (201 y 409), permisos, busy, códigos expirados con reloj controlado y notificaciones. La configuración del reloj se inyecta solo en createBackend para pruebas.

La prueba inicial R2 falló porque el módulo de emparejamiento aún no existía (RED). GREEN con implementación y smoke adaptado. Se verificó instalación limpia desde schema.sql y migración de una copia restaurada de `_backup/r2_1790490647432.sql` en `possys_r2_restore_1790490647432`; después se aplicó 009 atómicamente a possys_db. Snapshot previo y posterior exactamente iguales para los conteos y ratings actuales. El script F1 de las 126 atribuciones históricas también pasó en su copia original `possys_v2_restore_20260927`; esa fixture no se exige a la base actual, que ya contiene otros datos de trabajo.

El entorno local Estacion/.venv ahora usa Python 3.11 fuera del sandbox; ejecutar las pruebas con acceso a su intérprete instalado. No se reescribió el entorno. npm audit: 0. La consulta pip-audit actual no pudo ejecutarse porque pip_audit no está instalado en este entorno; el resultado Python de la entrega anterior no se extrapola a este entorno nuevo. Los cambios previos de CORS del mismo origen de Claude se conservaron. No se modificó App usuario ni se incorporaron utilidades ajenas pendientes o el CSV modificado por otras tareas.

Autoevaluación R2: exactitud 4 (QR decodificado y datos preservados; falta prueba óptica desde teléfono), completitud 4 (flujo automatizado completo; hardware manual pendiente), claridad 4 (contrato R2 prevalece explícitamente sobre R1, conservada por historia), acción 4 (migración aplicada y comandos reproducibles; backend/estación deben arrancar con la versión nueva), concisión 4 (histórico de verificaciones conservado). Promedio 4,0; mejoras por impacto: ejecutar E2E web de Claude y F5.2 física con dos cámaras y teléfono. Evaluación acorde al alcance automatizado entregado.

## Encargo 2 · correcciones tras E2E de Claude

Verificación final: 14 pruebas backend y 11 estación, todas GREEN; smoke HTTP/WS 217 comprobaciones y cliente Python real 13. La regresión CSP reprodujo `script-src-attr 'none'` y `upgrade-insecure-requests` antes del arreglo; ahora GET /login.html devuelve handlers inline permitidos y ningún upgrade forzado. El schema regenerado pasa la prueba de ausencia de transaction_timeout y el smoke lo instala en una base vacía. No se ejecutó un servidor PostgreSQL 16 independiente.

Registro admite null en los tres opcionales; PUT/GET verifica borrado individual tras asignar valores. Teléfono, fecha de nacimiento y perfil obligatorio conservan 400 para null. WS y bandejas pending/history comprueban nombre y avatar. Estos cambios se documentan como Revisión 1 (aditiva); se conservaron las firmas anteriores.

Autoevaluación de esta revisión: exactitud 4 (sin instancia PG16), completitud 4 (F5.2 físico sigue pendiente fuera de este encargo), claridad 4 (SQL de solicitudes compacto), acción 4 (comandos reproducibles; necesita hardware para F5.2), concisión 4 (evidencia histórica más revisión). Promedio 4,0; mejoras: corroborar en PG16 y ejecutar F5.2 físico. La evaluación distingue el encargo de las verificaciones manuales pendientes.

Ejecutada el 26 de septiembre de 2026 (México), 27 de septiembre UTC. Alcance: P0.1/P0.2/P0.4/P0.5, F0, F1, F2.0, F2, F4 y F5.1. El frontend independiente pertenece a Claude.

## Resultados y reproducción

Desde la raíz Expo, con backend/.env local y PostgreSQL disponible:

```powershell
node --test --experimental-test-coverage backend/tests/*.test.js
node scripts/run-smoke.js --station
Estacion/.venv/Scripts/python.exe -m unittest discover -s Estacion/tests -p 'test_*.py'
Estacion/.venv/Scripts/python.exe -m py_compile Estacion/main.py Estacion/backend_client.py Estacion/session.py
node scripts/verify-f1.js possys_v2_restore_20260927
```

- Backend: 11 pruebas, 0 fallos; arranque falla sin JWT_SECRET o con espacios.
- Smoke: 194 comprobaciones HTTP/WS sobre una base nueva, más 13 desde el cliente Python real. Cuentas y contraseñas aleatorias se generan solo en memoria. Se borra únicamente la base temporal creada por esa ejecución tras éxito; ante fallo se conserva para diagnóstico.
- Estación: 11 pruebas, 0 fallos; Tk, debounce, racha, frames sin alerta, guardado fallido/reintento y dos workers MediaPipe Tasks con video sintético. Las pruebas Tk requieren Tcl y permisos de ejecución local fuera del sandbox restrictivo.
- Cobertura conjunta medida: líneas 97,04%; ramas 77,84%; funciones 88,83%. No se declara 80% de cobertura de ramas. Faltan, entre otras, rutas de error de códigos, heartbeat WS y límites de tickets.
- npm audit: 0 vulnerabilidades. pip-audit: ninguna vulnerabilidad conocida. No equivale a una auditoría completa del producto.
- El transporte WS de smoke también pasó las 194 comprobaciones forzando el fallback sin WebSocket global, para Node 18/20 con fetch nativo.
- git diff --check y compilación Python: sin errores.

El smoke cubre roles, IDOR entre gimnasios/usuarios, registro y consentimiento, códigos expirados/revocados, disponibilidad ligada a WS, solicitudes y eventos, alertas/deduplicación/cuota, QR, reclamación/liberación, guardado idempotente, modos de sesión, paneles y cambios inmediatos de permisos. El caso de login superadmin usa una cuenta efímera con el mismo camino de autenticación: no se ejercitan credenciales de producción ni se modifican cuentas reales para pruebas.

## Preservación de datos

Respaldo previo: `_backup/possys_db_2026-09-27T02-39-29-069Z.sql`, con snapshot adjunto. Se restauró y verificó antes de migrar. Las ocho migraciones se aplicaron atómicamente en copia y luego en la base real. La instalación limpia desde database/schema.sql también pasó.

La comparación final con el snapshot previo pasó exactamente: users 7, gyms 1, sessions 65, trainer_assignments 3, trainer_ratings 2, realtime_alerts 505, alerts 0. Los dos ratings permanecen en 81,00 y 82,21, con sus totales y promedios originales. Hay 126 atribuciones históricas (65 + 61); las sesiones nuevas tienen un único trainer_id. Solo assigned modifica ratings. Los roles actuales son 1 superadmin, 1 admin, 2 trainer y 3 user.

El esquema tiene 13 tablas incluyendo _migrations: la estimación de nueve del plan no incluía las tablas necesarias para conservar atribuciones históricas y registrar estaciones. Una cuenta históricamente calificada actualmente tiene rol user; su rating y atribuciones se conservaron sin convertirla en trainer.

## Entrega y límites

Contrato congelado en docs/API_v2.md, commit c5defc4: incorpora las peticiones de Claude sobre registro/perfil, códigos, tickets, mensajes WS exactos y CSV de 16 columnas. El backend conserva las firmas congeladas.

RED/GREEN: F0 5816883 → be23fae; F1 7264b04 → a612e12; F2 69a494b → 4e2c594; F4 207a2a8 → 52b6b14. Los commits finales de F5.1 están registrados en docs/COORDINACION.md.

Solo se detectó una cámara USB física. El ciclo automatizado usa dos videos; faltan el recorrido físico dual, escaneo desde teléfono, legibilidad del código a dos metros y los recorridos del frontend F5.2 de Claude. No se declara completado F5 completo. El dataset real se normaliza con respaldo al arrancar el backend; las pruebas usan archivos aislados y verifican preservación y deduplicación por timestamp.

## Autoevaluación

Entrega verificada en bases aisladas y con histórico real intacto; validación física pendiente.

| Eje | Nota | Evidencia y mejora concreta |
|---|---|---|
| Exactitud | 4 | Conteos/ratings idénticos, tests pasan; falta corroborar el comportamiento con dos dispositivos físicos. |
| Completitud | 4 | F5.1 implementado y ejecutado; el login real se sustituye explícitamente por fixture y las ramas cubiertas son 77,84%. |
| Claridad | 4 | Contrato y comandos reproducibles; algunas rutas backend compactas dificultan leer las condiciones de error. |
| Acción | 4 | Smoke y estación instalados y ejecutables; el recorrido físico requiere conectar la segunda cámara. |
| Concisión | 4 | Evidencia centralizada; contrato extenso por la cantidad de endpoints y variantes necesarias. |

Promedio: 4,0/5. Mejoras por impacto: ejecutar F5.2 con hardware y frontend; ampliar pruebas de errores y desconexión WS; mejorar formato de rutas backend sin cambiar su contrato. ¿Coincidiría el usuario? Probablemente, si distingue F5.1 automatizado de F5.2 manual pendiente.
