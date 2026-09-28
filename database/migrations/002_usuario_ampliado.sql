-- 002_usuario_ampliado
SET search_path TO public;
ALTER TABLE users ADD COLUMN phone            VARCHAR(30);
ALTER TABLE users ADD COLUMN birth_date       DATE;

-- Perfil (OBLIGATORIO al registro)
ALTER TABLE users ADD COLUMN sex              VARCHAR(20)  CHECK (sex IN ('F','M','X','prefiero_no_decir'));
ALTER TABLE users ADD COLUMN weight_kg        NUMERIC(5,2) CHECK (weight_kg  BETWEEN 20 AND 400);
ALTER TABLE users ADD COLUMN height_cm        NUMERIC(5,1) CHECK (height_cm BETWEEN 80 AND 260);
ALTER TABLE users ADD COLUMN goal             VARCHAR(200);

-- Médico (OPCIONAL + consentimiento)
ALTER TABLE users ADD COLUMN medical_conditions   TEXT;
ALTER TABLE users ADD COLUMN doctor_name          VARCHAR(120);
ALTER TABLE users ADD COLUMN doctor_phone         VARCHAR(30);
ALTER TABLE users ADD COLUMN medical_consent_at   TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN medical_consent_ip   INET;

-- Biométricos (OPCIONAL)
ALTER TABLE users ADD COLUMN resting_hr       INT      CHECK (resting_hr  BETWEEN 30 AND 220);
ALTER TABLE users ADD COLUMN blood_pressure   VARCHAR(20);
ALTER TABLE users ADD COLUMN chronic_conditions TEXT;
ALTER TABLE users ADD COLUMN injuries         TEXT;

-- Experiencia (OPCIONAL)
ALTER TABLE users ADD COLUMN experience_level VARCHAR(20) CHECK (experience_level IN ('principiante','intermedio','avanzado'));
ALTER TABLE users ADD COLUMN training_years    NUMERIC(4,1) CHECK (training_years BETWEEN 0 AND 80);
ALTER TABLE users ADD COLUMN previous_sports   TEXT;

-- Operacional
ALTER TABLE users ADD COLUMN is_available      BOOLEAN NOT NULL DEFAULT FALSE; -- D3, solo role='trainer'
ALTER TABLE users ADD COLUMN registered_with_code UUID;

-- Alta de entrenador: certificado textual previsto en F2.2.
ALTER TABLE users ADD COLUMN certificate TEXT;

INSERT INTO _migrations(id,name) VALUES (2,'002_usuario_ampliado');
