# Motor biomecánico v3 · POSSYS

Fecha: 27-sep-2026. Archivos: `Estacion/biomech.py` (estación) y `App usuario/src/modules/biomech.js` (monitoreo móvil). Las dos versiones implementan la misma lógica. `tests/test_js_parity.py` comprueba que emiten las mismas alertas en los mismos frames.

## 1. Por qué fallaba

| Problema en v2 | Efecto |
|---|---|
| El valgo exigía cuatro ángulos exactos a la vez (rodilla izq. 164°, der. 180°, tobillo 153°, 175°, ±3°) | Esos valores salieron de un solo video. Con otra persona, otra cámara u otro frame casi nunca coinciden, y por eso **el móvil no detectaba valgo** |
| Los ángulos se calculaban en coordenadas normalizadas (0‒1), no en píxeles | En una imagen de 960×540 el eje X se comprime. Todos los ángulos quedaban deformados |
| La estación estiraba cualquier fuente a 960×540 | Un celular en vertical (1080×1944) se aplastaba y los ángulos cambiaban |
| La convergencia de rodillas usaba una distancia absoluta (0.05 del ancho de imagen) y **solo al bajar** | Dependía de la distancia a la cámara. El valgo ocurre sobre todo al subir |
| Los "pies hacia dentro" se contaban como valgo | Generaba falsos positivos |
| "Espalda arqueada" = torso a más de 25° de la vertical | Una sentadilla correcta inclina el torso 30‒45°, así que **alertaba casi en cada repetición** |
| "Cadera adelantada" = cadera > 155° y torso > 10° | Se cumplía estando de pie |
| Se evaluaba cada frame, sin fase ni repetición | Una sola repetición podía disparar varias alertas |
| El móvil aplicaba reglas de rodilla y de espalda sin importar la vista | Con el celular de lado aparecían "valgos" y con el celular de frente aparecían "espaldas" |
| El móvil también comparaba cada frame con las filas del CSV (±3°) | Esas coincidencias son aleatorias: 30 filas, casi todas de press banca y sin ángulos de codo |
| La estación usaba el modelo *lite* y la API Tasks sin suavizado | Los landmarks venían con más ruido |

Sobre el dataset: `dataset/patrones.csv` tiene 30 filas, cada una un solo frame. Hay 4 de peso muerto y 26 de press banca, y las columnas de codo están vacías. No alcanza para entrenar ni para fijar umbrales, y tampoco hay filas de valgo. Por eso la validación se hizo con los **videos etiquetados** de `Local/Videos` (C_ = correcto, I_ = incorrecto).

## 2. Qué se mide ahora (métricas con respaldo)

**Valgo de rodilla (vista frontal)**
- **FPPA** (*Frontal Plane Projection Angle*): el ángulo cadera‑rodilla‑tobillo proyectado en la imagen. Es positivo cuando la rodilla se va hacia la línea media. Es la medida 2D más usada en clínica para el valgo dinámico y se ha comparado contra captura 3D (Willson & Davis 2008; Munro, Herrington & Carolan 2012). Umbral: 12°. Solo se aplica cuando el muslo no está muy escorzado (≥ 60 % de su largo de pie).
- **KASR** (*knee‑to‑ankle separation ratio* = separación de rodillas ÷ separación de tobillos; Mizner et al. 2012). Hay alerta si:
  - KASR < 0.90 con profundidad ≥ 30 % **y** las rodillas no se abrieron al menos 10 % respecto a la postura de pie, o
  - KASR cae ≥ 20 % respecto a la postura de pie (las rodillas se juntan).
- El lado medial se calcula respecto a la línea media del cuerpo. Por eso da igual si la imagen está espejada o qué pierna es la izquierda (hay prueba de espejo).

**Tronco (vista lateral o diagonal)**, con los landmarks 3D *world* de MediaPipe. El eje vertical se calibra con la persona de pie, así que la inclinación de la cámara no se suma al ángulo.
- **Sentadilla:** tronco − tibia > 15°. Se basa en la guía de mantener el tronco aproximadamente paralelo a la tibia (Schoenfeld 2010, NSCA). Solo se evalúa con la rodilla por debajo de 130°.
- **Cadera se dispara** (*good‑morning squat*): en el ascenso, el tronco se inclina 8° más que en el fondo aunque la cadera ya subió 10 %.
- **Peso muerto:** tronco > 60° con rodillas casi extendidas (> 150°). En el rumano el límite es 85°.

**Filtrado y lógica temporal**
- Mediana de 5 frames sobre FPPA y KASR. One Euro Filter (Casiez et al. 2012) cuando el backend no suaviza (API Tasks).
- La altura de pie se toma como mediana de 7 frames con un máximo móvil de 6 s. Así se adapta si la persona se acerca o se aleja, y olvida lecturas malas.
- Las repeticiones se detectan con histéresis: la repetición empieza al 12 % de profundidad y termina al 6 %. En peso muerto se sigue la altura de los hombros.
- La postura incorrecta debe sostenerse 160 ms. Se emite **una alerta por tipo y por repetición**, y solo dentro de una repetición.
- Se exige visibilidad ≥ 0.5 en los landmarks usados.
- La vista (frontal, lateral o diagonal) se detecta por el giro 3D de hombros y caderas. En la estación, si la cámara "frontal" no está de frente, no se evalúa y el panel lo indica.

## 3. Resultados con los videos etiquetados

Landmarks del modelo `pose_landmarker_full`. Se procesaron todos los frames y se obtuvo el mismo resultado con la vista fija y con la vista automática.

| Video | Etiqueta | Reps | Alertas | Resultado |
|---|---|---|---|---|
| C_Sen_1 (diagonal) | correcto | 2 | 0 | ✔ |
| C_Sen_2 (frontal) | correcto | 6 | 0 | ✔ |
| C_Sen_3 (frontal) | correcto | 10 | 0 | ✔ |
| C_Pes_1 (frontal) | correcto | 5 | 0 | ✔ |
| I_Sent_VR_1 | valgo | 1 (incompleta) | 1 | ✔ |
| I_Sent_VR_2 | valgo leve | 4 | 2 | ✔ (2 de 4 reps) |
| I_Sent_VR_3 | valgo | 10 | 9 | ✔ |
| I_Sent_EA_1 (diagonal) | tronco | 6 | 3 | ✔ (2 de 6 reps) |
| I_Pes_EA_1 (diagonal) | espalda redondeada | 2 | 0 | ✘ no detectable (ver límites) |

**0 falsos positivos en 23 repeticiones correctas.** Esto se mantiene al mover cada umbral ±20‒25 % (FPPA 9‒15°, KASR 0.85‒0.95, tronco‑tibia 12‒20°, persistencia 100‒250 ms). Los umbrales no están afinados a un video en particular.

Con el modelo *lite* tampoco hay falsos positivos, pero detecta menos: VR_2 1 alerta, VR_3 6. Por eso la estación usa *full* si encuentra `models/pose_landmarker_full.task`.

## 4. Límites (decirlos en la exposición)

- **La espalda redondeada (flexión lumbar) no se puede medir** con 33 puntos: MediaPipe no tiene puntos en la columna. También probé con la silueta de segmentación y no separó correcto de incorrecto. Lo que sí se mide es la inclinación del tronco y la coordinación cadera‑pecho. La alerta ya no dice "espalda arqueada", sino "tronco demasiado inclinado" o "cadera sube antes que el pecho".
- La validación usa 9 videos, casi todos de la misma persona. Para respaldarla hacen falta más personas, cámaras, ropa y cargas. Se usa `Estacion/tools/validar_videos.py CARPETA`, que imprime la tabla de aciertos, y cada video nuevo se agrega como fixture.
- Monocular 2D: el FPPA y el KASR dependen de que la cámara quede de frente a la altura de la rodilla o la cadera. La literatura reporta errores de 3‒10° contra laboratorio en ángulos de rodilla y cadera.
- Press banca y press militar no tienen reglas nuevas: el CSV no trae ángulos de codo. Para agregarlas hay que grabar videos laterales etiquetados por repetición.

## 5. Cómo etiquetar datos útiles (en vez de filas sueltas)

Grabar **repeticiones completas** con ambas cámaras, nombrarlas `C_/I_<ejercicio>_<falla>_<n>.mp4` y anotar qué repeticiones fallan. Etiquetar una fila por frame (como hace hoy `debug-angulos.html`) no sirve para validar alertas que dependen del tiempo.

## Referencias

- Bazarevsky V. et al. (2020). BlazePose: On‑device Real‑time Body Pose Tracking. CVPR Workshops.
- Casiez G., Roussel N., Vogel D. (2012). 1€ Filter. CHI.
- Hewett T. E. et al. (2005). Biomechanical measures of neuromuscular control and valgus loading of the knee predict ACL injury risk. Am J Sports Med 33(4).
- Mizner R. L. et al. (2012). Comparison of 2‑dimensional measurement techniques for predicting knee angle and moment during a drop vertical jump. Clin J Sport Med 22(3).
- Munro A., Herrington L., Carolan M. (2012). Reliability of 2‑dimensional video assessment of frontal‑plane dynamic knee valgus during common athletic screening tasks. J Sport Rehabil 21(1).
- Schoenfeld B. J. (2010). Squatting kinematics and kinetics and their application to exercise performance. J Strength Cond Res 24(12).
- Uhlrich S. D. et al. (2023). OpenCap: Human movement dynamics from smartphone videos. PLOS Comput Biol 19(10).
- Willson J. D., Davis I. S. (2008). Utility of the frontal plane projection angle in females with patellofemoral pain. J Orthop Sports Phys Ther 38(10).
