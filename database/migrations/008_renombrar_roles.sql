-- 008_renombrar_roles
SET search_path TO public;
-- Verificar ANTES: role_trainer_req muestra 2 filas con 'trainer'. Si el usuario ya
-- tiene entrenador asignado, sus sesiones NO deben volverse 'unsupervised'.
ALTER TYPE user_role RENAME VALUE 'admin'     TO 'superadmin';
ALTER TYPE user_role RENAME VALUE 'gym_admin' TO 'admin';

INSERT INTO _migrations(id,name) VALUES (8,'008_renombrar_roles');
