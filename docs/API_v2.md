# Contrato API POSSYS v2

Estado: **CONGELADO R2** · Revisión 2 · 2026-09-27 · Codex. La sección R2 al final sustituye las reglas anteriores de QR, reserva, TTL de solicitudes y selección de tickets. El resto, incluida Revisión 1, se conserva.
Base: `/api`. JSON UTF-8. IDs UUID; fechas ISO 8601 UTC; números JSON (no cadenas) en perfil. Los campos opcionales ausentes se devuelven como `null`. HTTP usa `Authorization: Bearer <token>`. Roles: `superadmin`, `admin` (gimnasio), `trainer`, `user`. Los permisos se consultan en BD; el JWT contiene `id` y `username`, nunca el rol. No devolver password_hash, secretos ni IP de consentimiento.

Errores: `{ "error": "mensaje" }`; 400 validación, 401 autenticación, 403 permiso/código inválido, 404 recurso, 409 conflicto, 429 límite. Excepción de selección de entrenador: 409 con el objeto `trainer_unavailable` descrito abajo. Las listas son arrays salvo donde se indique un objeto. Endpoints desconocidos `/api/*`: 404 JSON.

## Cuenta y perfil

| Método | Ruta | Permiso | Respuesta |
|---|---|---|---|
| POST | `/auth/login` | público | 200 `{token,user}` |
| POST | `/auth/register` | público con código | 201 `{token,user}` |
| GET | `/auth/me` | autenticado | 200 `user` completo |
| PUT | `/auth/me` | autenticado, propio | 200 `user` completo |

Login: `{username,password}`. 10 intentos/min/IP. Registro: 5/min/IP.

Registro:
```json
{
  "code":"ABCD-1234", "username":"nuevo_usuario", "email":"persona@example.invalid",
  "phone":"5550000000", "password":"contraseña de prueba", "full_name":"Nombre de ejemplo", "birth_date":"2000-01-01",
  "perfil":{"sex":"prefiero_no_decir","weight_kg":70,"height_cm":170,"goal":"Mejorar técnica"},
  "medico":{"medical_conditions":"","doctor_name":"","doctor_phone":"","consent":true},
  "biometrico":{"resting_hr":65,"blood_pressure":"120/80","chronic_conditions":"","injuries":""},
  "experiencia":{"experience_level":"principiante","training_years":0,"previous_sports":""}
}
```
Cuenta y perfil son obligatorios; contraseña >=8, sexo `F|M|X|prefiero_no_decir`, peso 20..400, altura 80..260. Fecha YYYY-MM-DD válida, no futura. Opcionales: médico, biométricos, experiencia. Los datos de salud (incluidas chronic_conditions/injuries) requieren `medico.consent=true`. Guardar consentimiento timestamp/IP en servidor. `role` y `gym_id` enviados se ignoran: siempre `user`; gimnasio y asignación se heredan del código. Registro y consumo de código son una transacción con bloqueo. Un código ilimitado tiene max_uses=null. Username/email únicos →409.

`user` en login, registro, GET/PUT me tiene esta forma exacta (campos planos originales más bloques nuevos):
```json
{
  "id":"uuid", "username":"nuevo_usuario", "email":"persona@example.invalid",
  "full_name":"Nombre de ejemplo", "role":"user", "gym_id":"uuid", "gym_name":"Gimnasio",
  "avatar_initials":"NE", "created_at":"ISO", "phone":"5550000000", "birth_date":"2000-01-01",
  "is_available":false, "certificate":null, "registered_with_code":"uuid",
  "perfil":{"sex":"prefiero_no_decir","weight_kg":70,"height_cm":170,"goal":"Mejorar técnica"},
  "medico":{"medical_conditions":null,"doctor_name":null,"doctor_phone":null,"consent":false,"medical_consent_at":null},
  "biometrico":{"resting_hr":null,"blood_pressure":null,"chronic_conditions":null,"injuries":null},
  "experiencia":{"experience_level":null,"training_years":null,"previous_sports":null}
}
```
PUT me acepta `full_name,phone,birth_date,perfil,medico,biometrico,experiencia` parciales. Nunca acepta role/gym_id/is_available/certificate. Si se editan datos de salud se exige consentimiento. Campos legados incompletos permanecen null; editar un bloque no obliga a rellenar todos los demás.

## Códigos

| Método | Ruta | Permiso | Respuesta |
|---|---|---|---|
| POST | `/codes/validate` | público | 200 `{valid,gym_name?,trainer_name?}` |
| GET | `/codes/mine` | trainer/admin | 200 array de códigos propios/del gimnasio |
| POST | `/codes` | superadmin/admin | 201 código |
| POST | `/codes/mine/rotate` | trainer | 201 código (revoca los anteriores) |
| PATCH | `/codes/:id/revoke` | dueño/superadmin | 200 `{ok:true}` |

Validar `{code}` no revela IDs ni contactos; inválido/expirado/revocado/ag otado → `{valid:false}`. Formato 4 letras-guion-4 dígitos, case-insensitive al recibir. Código: `{id,code,gym_id,trainer_id,uses,max_uses,active,expires_at,created_at}`. Emitir superadmin `{trainer_id?,gym_id?,max_uses?,expires_at?}`; admin cuerpo vacío, gimnasio del solicitante. Para trainer, un único código activo e ilimitado. Rotación y registro serializados. Los entrenadores existentes pueden generar el primero al rotar.

## Paneles y disponibilidad

| Método | Ruta | Permiso | Cuerpo / respuesta |
|---|---|---|---|
| POST | `/admin/trainers` | superadmin | `{full_name,phone,email,password,birth_date,certificate?,gym_id?}` →201 `{user,access_code}` |
| GET | `/admin/trainers` | superadmin | array de entrenadores |
| GET | `/admin/trainers/:id` | superadmin | entrenador |
| PUT | `/admin/trainers/:id` | superadmin | `{full_name?,phone?,email?,birth_date?,certificate?,gym_id?}` → entrenador |
| DELETE | `/admin/trainers/:id` | superadmin | `{ok:true}`; revoca códigos, rol pasa a user, conserva histórico |
| GET | `/trainer/active` | autenticado | array `{id,full_name,avatar_initials}` |
| PUT | `/trainer/availability` | trainer | `{is_available:boolean}` → `{is_available}`; true sin WS→409 |
| GET | `/trainer/my-users` | trainer | usuarios asignados y estadísticas |
| GET | `/trainer/user/:userId/progress` | trainer asignado | últimas 30 sesiones |
| GET | `/trainer/user/:userId/profile` | trainer asignado del mismo gimnasio | perfil de consulta, con salud condicionada a consentimiento |
| GET | `/trainer/alerts` | trainer | últimas 50 alertas |
| PUT | `/trainer/alerts/read-all` | trainer | `{ok:true}` |
| PUT | `/trainer/alerts/:id/read` | trainer dueño | `{ok:true}` |
| GET | `/trainer/stats` | trainer | `{total_users,total_sessions,total_alerts,avg_score,rating,computed_at?}` |

Entrenador activo = rol trainer + is_available + >=1 WS abierto; listado solo del gimnasio del usuario (superadmin puede ver todos). Desconectar el último WS vuelve a no disponible. Alta genera username a partir del email (sufijo aleatorio en colisión), código reutilizable automático y avatar. gym_id opcional, no se inventa un gimnasio.

Perfil de consulta del entrenador: devuelve `id,username,full_name,phone,birth_date,perfil,medico,biometrico,experiencia` con los bloques descritos en cuenta y perfil; `medico` contiene `consent,medical_conditions,doctor_name,doctor_phone` (sin fecha ni IP de consentimiento). Requiere objetivo con rol `user`, asignación persistente y coincidencia de gimnasio no nulo del entrenador, usuario y asignación; sin acceso →403, UUID inválido →400. Sin consentimiento registrado, los campos médicos y biométricos son `null` y `medico.consent=false`. Nunca devuelve contraseñas, email, certificados, códigos ni metadatos de consentimiento. Respuesta `Cache-Control: no-store`. Las solicitudes en turno no conceden este permiso. No modifica el contrato de progreso ni requiere migraciones.

Gestión global (solo superadmin): `GET /admin/users?role=&gym_id=` → array; `PUT /admin/set-role {user_id,role}` → `{ok:true}`; `GET/POST /admin/gyms`, `PUT/DELETE /admin/gyms/:id`, `PUT /admin/assign-gym-admin {user_id,gym_id}`, `GET /admin/stats`, `DELETE /admin/users/:id`. Alta gimnasio `{name,address?,phone?}`. Roles nuevos exclusivamente. Cambiar un rol invalida su permiso HTTP inmediatamente y cierra sus WS.

Gestión gimnasio (solo admin): `GET /admin-gym/trainers`, `GET /admin-gym/users` (filtrados siempre por su gimnasio), `PUT /admin-gym/assign-trainer {user_id,gym_id?}` (vincula entrenador existente; no convierte usuarios), `PUT /admin-gym/unassign-trainer {user_id}` (retira vínculo de gimnasio; no cambia rol), `PUT /admin-gym/assign-user-to-trainer {trainer_id,user_id,gym_id?}`, `DELETE /admin-gym/remove-user-from-trainer {trainer_id,user_id}`, `GET /admin-gym/trainer/:id/assignments`, `PUT /admin-gym/set-trainer-role {user_id,trainer:boolean}` (da o retira el rol de entrenador a un miembro del gimnasio; solo entre `user` y `trainer`; al darlo emite su código de registro y devuelve `{role,access_code}`; al retirarlo desactiva sus códigos, borra sus asignaciones y cancela sus solicitudes pendientes). Superadmin no usa estas rutas: 403. Todos los objetivos y gym_id deben coincidir con el gimnasio del admin; cruce→403. Los roles admin/superadmin solo los cambia el superadmin.

## Solicitudes y tickets

| Método | Ruta | Permiso | Cuerpo / respuesta |
|---|---|---|---|
| POST | `/trainer-requests` | user | `{trainer_id,exercise}` →201 solicitud |
| GET | `/trainer/requests` | trainer | `{pending:[solicitud],history:[solicitud]}` |
| PUT | `/trainer/requests/:id/accept` | trainer dueño | 200 ticket (abajo) |
| PUT | `/trainer/requests/:id/reject` | trainer dueño | 200 `{ok:true,status:"rejected"}` |
| DELETE | `/trainer-requests/:id` | user dueño | 200 `{ok:true,status:"cancelled"}` |
| POST | `/station/tickets` | user | `{exercise,trainer_id?,accept_unsupervised?}` →201 ticket |
| GET | `/station/qr?ticket=CODE` | user dueño/estación del gimnasio | PNG |
| GET | `/station/tickets/:code` | user dueño/estación del gimnasio | ticket resuelto |

Solicitud: `{id,user_id,trainer_id,exercise,status,created_at,responded_at}`. Solo entrenadores activos del mismo gimnasio; duplicada pendiente→409. Aceptación es atómica; solo pending, activo y mismo gimnasio; genera ticket `on_duty`. Rechazo/cancelación notifica usuario/entrenador. Solicitud pendiente expira en 2 horas.

Ejercicios aceptados: `squat,deadlift,deadlift_rom,lunge,press,front_squat,press_banca`; se normalizan alias `sentadilla,peso_muerto,peso_muerto_rumano,zancada`. Las respuestas usan el código normalizado.

Ticket de creación/aceptación:
```json
{"ticket_code":"ABCD-1234","qr_png":"data:image/png;base64,...","mode":"assigned","expires_at":"ISO"}
```
`qr_png` es data URL listo para `<img>`. El contenido del QR es el código de texto. `mode=assigned|on_duty|unsupervised`. Elegir entrenador asignado activo→assigned. Si no está asignado, requiere solicitud aceptada; no se autoriza on_duty por el body. Sin entrenador exige `accept_unsupervised=true`, fuerza trainer_id=null. Si cae o requiere solicitud, 409:
```json
{"mode":"trainer_unavailable","ticket_code":null,"qr_png":null,"expires_at":null,"reason":"offline","active_trainers":[]}
```
reason=`offline|request_required`; frontend presenta lista de activos y crea solicitud. Esto resuelve la ambigüedad del plan entre selección y aceptación.

Resolver: `{ticket_code,status,username,user_id,trainer,trainer_mode,accept_unsupervised,exercise,expires_at,station_id,session_id}`; trainer=`{id,full_name}` o null. Estados: waiting→claimed→done; release permite claimed→waiting solo sin frames analizados; expirado→410; sin recursos→404. Polling del dueño permitido (petición Claude). El código por sí solo nunca da autorización.

## Estación PC

| Método | Ruta | Permiso | Cuerpo / respuesta |
|---|---|---|---|
| POST | `/station/register` | trainer/admin/superadmin | `{name?,gym_id?}` →201 `{station_id,gym_id}` |
| GET | `/station/tickets/next` | estación | 200 ticket resuelto o null |
| POST | `/station/tickets/:code/claim` | estación | 200 ticket resuelto |
| POST | `/station/tickets/:code/release` | estación dueña | 200 `{ok:true}` |
| POST | `/station/sessions` | estación dueña | resultado →201 `{id,created_at,score}` (reintento→200 mismo resultado) |

Estación = token del operador (trainer/admin/superadmin) + header `X-Station-Id`. Registrar deriva gimnasio del operador; superadmin exige gym_id. Reclamación por comparación de estado en transacción; una estación solo tiene un ticket claimed. Claim reserva sesión con source=station; permite ligar alertas durante el monitoreo. Entrenador/mode/user/exercise se toman del ticket, nunca del resultado enviado. Cierre actualiza esa misma sesión, marca done y emite `session_saved`. Expiración aplica a waiting, no corta un entrenamiento claimed. Resultado `{ticket_code,exercise,duration,score,knee_alerts,back_alerts,frames_analyzed,alert_details,resumen?}`. Conteos/duración enteros >=0, score 0..100.

La estación **consume** tickets generados por usuarios o solicitudes aceptadas; cuando no hay ticket muestra espera, no inventa un usuario. Muestra el QR/código del siguiente ticket, confirmación, countdown 15s con skip y monitoreo. Esta decisión resuelve el paso contradictorio F4.2 “no hay ticket→QR del siguiente usuario”.

## Sesiones, alertas y dataset

| Método | Ruta | Permiso | Respuesta |
|---|---|---|---|
| POST | `/sessions` | user, propio móvil | 201 `{id,created_at}` |
| GET | `/sessions` | autenticado, propio | array últimas 50 |
| POST | `/alerts/realtime` | user o estación autorizada | 200 `{ok:true,alerted:n,deduplicated?:true}` |
| GET | `/patrones` | autenticado | `{csv,count}` |
| POST | `/patrones` | superadmin/admin | `{csv}` → `{ok:true,total,added}` |

Sesión móvil acepta ejercicio, duration, score, knee_alerts, back_alerts, frames_analyzed, resumen, patrones, ejercicios_complementarios, alert_details, filename, trainer_id?, trainer_mode?, ticket_code?. source siempre mobile. Si hay ticket se autoriza su dueño y entrenador/modo de servidor. Sin ticket: assigned requiere asignación válida y mismo gimnasio; unsupervised fuerza trainer_id=null; on_duty exige ticket aprobado. Para mantener la cámara móvil actual, omitir trainer_id/mode deriva un único entrenador válido asignado; si no hay uno, unsupervised. Con varios válidos pide selección (409).

Alerta: `{alert_type,detail?,exercise?,ticket_code?,session_id?,trainer_id?,trainer_mode?}`. alert_type<=20, detail<=2000. Solo entrenador autorizado por ticket/asignación/sesión. Estación exige ticket claimed propio. Throttle 3s por sesión/ticket y tipo, 60/min por usuario efectivo. Sin entrenador→alerted=0 y sin push. WS se emite después de persistir. Nunca usar un trainer_id enviado sin validarlo.

Dataset: 10 POST/min. Cabecera canónica de 16 por nombre: `label,exercise,timeVideo,lKneeAngle,rKneeAngle,lAnkleAngle,rAnkleAngle,lHipAngle,rHipAngle,lElbowAngle,rElbowAngle,torsoAngle,backAngle,ratio,tolerance,timestamp`. Migrar filas antiguas de 14 insertando codos vacíos, aceptar archivos mezclados 14/16, dedup por timestamp por nombre; append después de normalizar una sola vez. Se preservan los datos existentes. No tocar copias CSV fuera del alcance.

## WebSocket: JSON exacto

Conectar a ws/wss del mismo backend: `/?token=<JWT>`. Ping/pong cada 30s (frames WS); payload máximo 64KiB. HTTP y WS consultan rol actual. Cliente se registra solo después de autenticar.

Confirmación:
```json
{"type":"connected","userId":"uuid","role":"trainer"}
```
Nueva solicitud al entrenador:
```json
{"type":"new_request","request":{"id":"uuid","user_id":"uuid","trainer_id":"uuid","exercise":"squat","status":"pending","created_at":"ISO","responded_at":null}}
```
Aceptación al usuario:
```json
{"type":"request_accepted","request_id":"uuid","ticket_code":"ABCD-1234","qr_png":"data:image/png;base64,...","mode":"on_duty","expires_at":"ISO"}
```
Rechazo/cancelación/expiración:
```json
{"type":"request_updated","request_id":"uuid","status":"rejected"}
```
Alerta al entrenador (compatible con el tipo actual):
```json
{"type":"new_alert","alert":{"id":"uuid","alert_type":"knee_valgus","detail":"mensaje","user_id":"uuid","user_name":"Nombre","user_avatar":"NE","exercise":"squat","created_at":"ISO","read":false,"trainer_mode":"assigned","source":"station","session_id":"uuid"}}
```
Cambio de ticket al usuario y operador:
```json
{"type":"ticket_updated","ticket_code":"ABCD-1234","status":"claimed","station_id":"uuid","session_id":"uuid"}
```
Sesión final al usuario y operador:
```json
{"type":"session_saved","ticket_code":"ABCD-1234","session_id":"uuid","score":90}
```
Mensajes perdidos se recuperan por polling; WS acelera, no determina el estado persistente. El trainer debe esperar `connected` antes de poner availability=true.

## Revisión 1 (aditiva)

Los objetos de solicitud en `GET /api/trainer/requests` (`pending` e `history`), `POST /api/trainer-requests` y WS `new_request.request` añaden `user_name` (full_name, o username si el nombre está vacío) y `user_avatar` (avatar_initials). Todos los campos anteriores se conservan. Ejemplo de campos añadidos: `"user_name":"Nombre del usuario","user_avatar":"NU"`.

Las firmas y campos existentes del contrato congelado se conservan. En `POST /api/auth/register` y `PUT /api/auth/me`, los opcionales `biometrico.resting_hr`, `experiencia.training_years` y `experiencia.experience_level` aceptan `null` para borrar su valor; `GET /api/auth/me` devuelve `null` después del borrado. Borrar `resting_hr` no exige consentimiento; enviar un valor de salud nuevo conserva la exigencia de `medico.consent:true`. `phone`, `birth_date` y los campos obligatorios de `perfil` no pueden quedar vacíos ni ser `null` (400). Omitir un campo en PUT conserva su valor anterior.

## Revisión 2 · 2026-09-27

Cambio de contrato expresamente pedido por el usuario: **la estación muestra el QR y el teléfono lo escanea**. Esta sección prevalece sobre el flujo de tickets sueltos del gimnasio de R1/F2.0. No cambia el formato de claim, release, sessions, alertas ni perfiles. Los tickets anteriores sin estación no se seleccionan por tickets/next; no se borran datos históricos.

### URL y persistencia

`PUBLIC_URL` opcional configura la base pública (sin credenciales). Si falta se detecta la primera IPv4 privada no interna de `os.networkInterfaces()` y el puerto `PORT` (3000 por defecto). Si no hay IPv4 privada, debe configurarse PUBLIC_URL. QR = `${base}/index.html?station=${pair_code}`. El teléfono usa su cámara normal, abre la app y se autentica.

`pair_code` cumple `^\d{6}$`, conserva ceros iniciales y tiene TTL de diez minutos. Hay uno activo por estación y no se repite entre estaciones. Se persiste por migración `009_station_pairing.sql`. Consumirlo desactiva el emparejamiento libre; el código consumido se conserva durante la reserva para consultar ocupación o `reserved_by_me`. Al liberar la estación se genera un código nuevo. Expiración libre también genera uno nuevo. Las reservas y tickets se modifican bajo bloqueo de estación para impedir dos usuarios simultáneos.

### Operador de estación

Token de operador (`trainer|admin|superadmin`) + `X-Station-Id`. La estación debe pertenecer al operador y a su gimnasio.

`GET /api/station/pairing` → 200:
```json
{"state":"idle","pair_code":"482913","qr_png":"data:image/png;base64,...","url":"http://example.invalid:3000/index.html?station=482913","expires_at":"ISO","station_name":"Estación 1","user":null,"request":null,"ticket":null}
```

| state | Campos y comportamiento |
|---|---|
| `idle` | Libre; pair_code, qr_png, url y expires_at presentes. Genera código si no hay o expiró. |
| `reserved_request` | user=`{id,username,full_name}`; request=`{id,trainer:{id,full_name},exercise,status,created_at}`; ticket=null. Espera aceptación hasta cinco minutos. |
| `ticket` | Ticket waiting ligado a esta estación; ticket es el objeto resuelto existente. user presente y request=null. |
| `busy` | Ticket claimed en curso; ticket resuelto y user presente. |

En todos los estados ocupados pair_code, qr_png, url y expires_at son null; station_name siempre está presente. WS al operador en cada cambio:
```json
{"type":"station_updated","station_id":"uuid","state":"idle|reserved_request|ticket|busy"}
```
Es solo un aviso: volver a GET. Polling cada 2–3 segundos recupera avisos perdidos.

`GET /api/station/tickets/next` → únicamente el siguiente waiting con station_id igual a esta estación; null si no hay. No selecciona tickets sueltos ni de otra estación, incluso dentro del mismo gimnasio.

`POST /api/station/tickets/:code/cancel` → estación dueña y ticket waiting; 200 `{ok:true}`. Ticket cancelled, usuario recibe ticket_updated/status cancelled y estación pasa a idle con código nuevo.

Claim pasa ticket→busy. Release pasa busy→ticket y mantiene el ticket ligado a la misma estación. Sessions conserva guardado idempotente; al finalizar pasa a idle con código nuevo. No expira un ticket claimed durante el ejercicio.

### Usuario

`GET /api/station/pairing/:pair_code` requiere rol user:

- 200 `{valid:true,station_name:"Estación 1",gym_name:"Gym"}` si existe, está dentro del TTL y pertenece al mismo gimnasio.
- 200 `{valid:false}` si no existe, expiró, tiene formato inválido o pertenece a otro gimnasio; no revela cuál.
- 409 `{error:"La estación está ocupada",reason:"station_busy"}` si reserved_request/ticket/busy pertenece a otro usuario.
- La reserva propia devuelve 200 valid:true con `reserved_by_me:true` (mientras el código esté dentro del TTL).

`POST /api/station/tickets` cuerpo `{exercise,trainer_id?,accept_unsupervised?,station_code}`. station_code obligatorio de seis dígitos; falta/formato/código inválido o expirado → 400. Se mantienen las reglas de asignación/disponibilidad y los modos. Trainer_unavailable conserva su objeto 409 y **añade station_code**, para reusarlo sin perder el emparejamiento. No consume el código ni reserva la estación en ese caso.

Si otro usuario ocupa la estación → 409:
```json
{"mode":"station_busy","ticket_code":null,"qr_png":null,"expires_at":null,"reason":"station_busy","active_trainers":[]}
```
Éxito → 201 `{ticket_code,qr_png:null,mode,expires_at,station_name}`; ticket con station_id, código consumido, estación→ticket. La app del teléfono ya no muestra QR. Un usuario que ya tiene reserva/ticket en esa estación no crea un segundo ticket (409).

`POST /api/trainer-requests` cuerpo `{trainer_id,exercise,station_code}`. station_code obligatorio; mismos controles de código/gimnasio/ocupación. Reserva la estación para el usuario en `reserved_request`, hasta **cinco minutos**. Conserva la respuesta solicitud de R1 y WS new_request con nombre/avatar. Aceptar crea ticket on_duty ligado a la estación; respuesta y WS request_accepted añaden station_name y usan qr_png:null. Si la reserva expiró, aceptación → 409. Rechazar, DELETE de solicitud o expirar produce idle con código nuevo; expiración notifica request_updated/status expired al usuario y entrenador. No se prolonga el plazo al consultar.

`DELETE /api/station/tickets/:code` → user dueño y ticket waiting; 200 `{ok:true,status:"cancelled"}`. Ticket cancelled, usuario recibe ticket_updated; operador recibe station_updated/idle y dispone de un código nuevo. Un ticket claimed no se cancela por esta ruta.

Los mensajes existentes ticket_updated y session_saved al usuario mantienen su forma. Request_accepted conserva sus campos y añade station_name.

### Pantalla de estación

`--name "Estación 1"` (default `Estación`) se envía al registro. Libre: QR grande, seis dígitos, nombre y "Escanea con la cámara de tu teléfono". Reserva: nombre del usuario y "Esperando a que <entrenador> acepte…". Ticket: confirmación de usuario/entrenador/ejercicio, Cancelar→/cancel, Comenzar→claim→countdown de 15 s con Saltar→monitoreo→guardar→QR nuevo. Cámaras duales, motor biomecánico y loop de login se conservan.
