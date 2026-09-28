-- 005_station_tickets
SET search_path TO public;
-- Registro persistente y aislamiento de estaciones por gimnasio.
CREATE TABLE stations (
 id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
 registered_by UUID NOT NULL REFERENCES users(id),
 gym_id UUID NOT NULL REFERENCES gyms(id),
 name VARCHAR(120) NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE station_tickets (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code         VARCHAR(16) UNIQUE NOT NULL,
    user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exercise     VARCHAR(30) NOT NULL,
    trainer_id   UUID REFERENCES users(id) ON DELETE SET NULL, -- NULL = accepta entrenar sin entrenador
    trainer_mode VARCHAR(20) NOT NULL DEFAULT 'assigned'
                 CHECK (trainer_mode IN ('assigned','on_duty','unsupervised')),
    request_id   UUID REFERENCES trainer_requests(id) ON DELETE SET NULL,
    status       VARCHAR(20) NOT NULL DEFAULT 'waiting'
                 CHECK (status IN ('waiting','claimed','done','expired','cancelled')),
    station_id   UUID REFERENCES stations(id) ON DELETE SET NULL,
    session_id   UUID REFERENCES sessions(id) ON DELETE SET NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at   TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '2 hours'),
    claimed_at   TIMESTAMPTZ
);
CREATE INDEX idx_station_tickets_status ON station_tickets(status, created_at DESC);

INSERT INTO _migrations(id,name) VALUES (5,'005_station_tickets');
