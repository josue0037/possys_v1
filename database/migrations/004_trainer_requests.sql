-- 004_trainer_requests
SET search_path TO public;
CREATE TYPE request_status AS ENUM ('pending','accepted','rejected','expired','cancelled');
CREATE TABLE trainer_requests (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    trainer_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exercise     VARCHAR(30) NOT NULL,
    status       request_status NOT NULL DEFAULT 'pending',
    station_code VARCHAR(16),
    session_id   UUID REFERENCES sessions(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    responded_at TIMESTAMPTZ
);
-- Una solicitud pendiente por (usuario, entrenador, ejercicio)
CREATE UNIQUE INDEX uq_trainer_requests_pending
    ON trainer_requests(user_id, trainer_id, exercise) WHERE status = 'pending';
CREATE INDEX idx_trainer_requests_trainer ON trainer_requests(trainer_id, status);

INSERT INTO _migrations(id,name) VALUES (4,'004_trainer_requests');
