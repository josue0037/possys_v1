-- 006_sessions_v2
SET search_path TO public;
ALTER TABLE sessions ADD COLUMN trainer_id   UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN trainer_mode VARCHAR(20) NOT NULL DEFAULT 'assigned'
    CHECK (trainer_mode IN ('assigned','on_duty','unsupervised'));
ALTER TABLE sessions ADD COLUMN source       VARCHAR(20) NOT NULL DEFAULT 'mobile'
    CHECK (source IN ('mobile','station'));
CREATE INDEX idx_sessions_trainer_mode ON sessions(trainer_id, trainer_mode);

INSERT INTO _migrations(id,name) VALUES (6,'006_sessions_v2');
