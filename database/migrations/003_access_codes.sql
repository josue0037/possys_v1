-- 003_access_codes
SET search_path TO public;
CREATE TABLE access_codes (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code        VARCHAR(16) UNIQUE NOT NULL CHECK (code ~ '^[A-Z0-9-]{6,16}$'),
    issued_by   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    gym_id      UUID REFERENCES gyms(id)  ON DELETE CASCADE,  -- NULL = global (superadmin)
    trainer_id  UUID REFERENCES users(id)  ON DELETE CASCADE,  -- NULL = no es de entrenador
    uses        INT NOT NULL DEFAULT 0,
    max_uses    INT CHECK (max_uses IS NULL OR max_uses > 0),  -- NULL = ilimitado (D4)
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    expires_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    used_at     TIMESTAMPTZ
);
CREATE INDEX idx_access_codes_trainer ON access_codes(trainer_id) WHERE active;
CREATE INDEX idx_access_codes_gym     ON access_codes(gym_id)     WHERE active;
ALTER TABLE users ADD CONSTRAINT fk_users_code FOREIGN KEY (registered_with_code) REFERENCES access_codes(id) ON DELETE SET NULL;

INSERT INTO _migrations(id,name) VALUES (3,'003_access_codes');
