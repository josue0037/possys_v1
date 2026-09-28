-- 007_trainer_ratings_d2
-- Decisión del usuario: conservar la atribución a ambos entrenadores en el histórico.
SET search_path TO public;
CREATE TABLE session_trainer_history (
    session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    trainer_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (session_id, trainer_id)
);
CREATE INDEX idx_session_trainer_history_trainer ON session_trainer_history(trainer_id);
INSERT INTO session_trainer_history(session_id,trainer_id)
SELECT s.id,ta.trainer_id FROM sessions s JOIN trainer_assignments ta ON ta.user_id=s.user_id;
COMMENT ON TABLE session_trainer_history IS 'Atribución histórica congelada en v2. No insertar sesiones nuevas aquí.';
UPDATE sessions s SET trainer_mode='unsupervised'
WHERE NOT EXISTS (SELECT 1 FROM session_trainer_history h WHERE h.session_id=s.id);
-- Solo rellenar trainer_id si la atribución original es inequívoca.
UPDATE sessions s SET trainer_id=h.trainer_id
FROM session_trainer_history h WHERE h.session_id=s.id
AND (SELECT count(*) FROM session_trainer_history x WHERE x.session_id=s.id)=1;

CREATE OR REPLACE FUNCTION recompute_trainer_rating(p_trainer_id UUID)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
 v_total_users INT; v_total_sessions INT; v_total_alerts INT;
 v_avg_score NUMERIC; v_rating NUMERIC;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM users WHERE id=p_trainer_id) THEN RETURN; END IF;
 SELECT count(DISTINCT user_id) INTO v_total_users FROM trainer_assignments WHERE trainer_id=p_trainer_id;
 SELECT count(*),coalesce(sum(coalesce(s.knee_alerts,0)+coalesce(s.back_alerts,0)),0),coalesce(avg(s.score),0)
 INTO v_total_sessions,v_total_alerts,v_avg_score
 FROM sessions s
 WHERE s.trainer_mode = 'assigned'
 AND (EXISTS (SELECT 1 FROM session_trainer_history h WHERE h.session_id=s.id AND h.trainer_id=p_trainer_id)
 OR (s.trainer_id=p_trainer_id AND NOT EXISTS (SELECT 1 FROM session_trainer_history h WHERE h.session_id=s.id)));
 v_rating:=CASE WHEN v_total_sessions>0 THEN greatest(0,100-(v_total_alerts::numeric/v_total_sessions)*5) ELSE 100 END;
 INSERT INTO trainer_ratings(trainer_id,total_users,total_sessions,total_alerts,avg_score,rating,computed_at)
 VALUES(p_trainer_id,v_total_users,v_total_sessions,v_total_alerts,v_avg_score,v_rating,now())
 ON CONFLICT(trainer_id) DO UPDATE SET total_users=excluded.total_users,total_sessions=excluded.total_sessions,
 total_alerts=excluded.total_alerts,avg_score=excluded.avg_score,rating=excluded.rating,computed_at=now();
END $$;

CREATE OR REPLACE FUNCTION trg_recompute_on_session()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE t_id UUID; s_id UUID;
BEGIN
 IF TG_OP <> 'INSERT' THEN
   IF OLD.trainer_id IS NOT NULL AND OLD.trainer_mode='assigned' THEN PERFORM recompute_trainer_rating(OLD.trainer_id); END IF;
   s_id:=OLD.id;
 END IF;
 IF TG_OP <> 'DELETE' THEN
   IF NEW.trainer_id IS NOT NULL AND NEW.trainer_mode='assigned' THEN PERFORM recompute_trainer_rating(NEW.trainer_id); END IF;
   s_id:=NEW.id;
 END IF;
 FOR t_id IN SELECT trainer_id FROM session_trainer_history WHERE session_id=s_id LOOP
   PERFORM recompute_trainer_rating(t_id);
 END LOOP;
 RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS after_session_insert ON sessions;
CREATE TRIGGER after_session_insert AFTER INSERT OR UPDATE OR DELETE ON sessions
FOR EACH ROW EXECUTE FUNCTION trg_recompute_on_session();

-- ON DELETE CASCADE elimina la relación histórica antes de recalcularla.
CREATE FUNCTION trg_recompute_history_delete() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN PERFORM recompute_trainer_rating(OLD.trainer_id); RETURN NULL; END $$;
CREATE TRIGGER after_history_delete AFTER DELETE ON session_trainer_history
FOR EACH ROW EXECUTE FUNCTION trg_recompute_history_delete();

-- Verificar exactitud ANTES de confirmar la migración; cualquier discrepancia aborta.
CREATE TEMP TABLE rating_before_v2 ON COMMIT DROP AS
SELECT trainer_id,total_users,total_sessions,total_alerts,avg_score,rating FROM trainer_ratings;
-- El histórico contiene una atribución a una cuenta cuyo rol hoy es user.
-- Preservar sus cifras sin cambiar roles ni crear ratings nuevos durante F1.
SELECT recompute_trainer_rating(trainer_id) FROM rating_before_v2;
DO $$ BEGIN
 IF EXISTS (SELECT * FROM rating_before_v2 EXCEPT SELECT trainer_id,total_users,total_sessions,total_alerts,avg_score,rating FROM trainer_ratings)
 OR EXISTS (SELECT trainer_id,total_users,total_sessions,total_alerts,avg_score,rating FROM trainer_ratings EXCEPT SELECT * FROM rating_before_v2)
 THEN RAISE EXCEPTION 'PUNTO DE PARADA: no se preservan los ratings históricos'; END IF;
END $$;
INSERT INTO _migrations(id,name) VALUES (7,'007_trainer_ratings_d2');
