-- Instalación limpia POSSYS v2. Ejecutar con psql -v ON_ERROR_STOP=1.
BEGIN;

-- 001_baseline.sql
--
-- PostgreSQL database dump
--


-- Dumped from database version 18.3
-- Dumped by pg_dump version 18.3

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: uuid-ossp; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;


--
-- Name: EXTENSION "uuid-ossp"; Type: COMMENT; Schema: -; Owner:
--

COMMENT ON EXTENSION "uuid-ossp" IS 'generate universally unique identifiers (UUIDs)';


--
-- Name: user_role; Type: TYPE; Schema: public; Owner: jserrano
--

CREATE TYPE public.user_role AS ENUM (
    'admin',
    'gym_admin',
    'trainer',
    'user'
);



--
-- Name: recompute_trainer_rating(uuid); Type: FUNCTION; Schema: public; Owner: jserrano
--

CREATE FUNCTION public.recompute_trainer_rating(p_trainer_id uuid) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
    v_total_users INT;
    v_total_sessions INT;
    v_total_alerts INT;
    v_avg_score NUMERIC;
    v_rating NUMERIC;
BEGIN
    SELECT COUNT(DISTINCT ta.user_id) INTO v_total_users
    FROM trainer_assignments ta WHERE ta.trainer_id = p_trainer_id;

    SELECT COUNT(*), COALESCE(SUM(s.knee_alerts + s.back_alerts), 0),
           COALESCE(AVG(s.score), 0)
    INTO v_total_sessions, v_total_alerts, v_avg_score
    FROM sessions s
    JOIN trainer_assignments ta ON ta.user_id = s.user_id
    WHERE ta.trainer_id = p_trainer_id;

    -- rating: 100 minus penalty per average alert per session
    IF v_total_sessions > 0 THEN
        v_rating := GREATEST(0, 100 - (v_total_alerts::NUMERIC / v_total_sessions) * 5);
    ELSE
        v_rating := 100;
    END IF;

    INSERT INTO trainer_ratings (trainer_id, total_users, total_sessions, total_alerts, avg_score, rating, computed_at)
    VALUES (p_trainer_id, v_total_users, v_total_sessions, v_total_alerts, v_avg_score, v_rating, NOW())
    ON CONFLICT (trainer_id) DO UPDATE SET
        total_users = EXCLUDED.total_users,
        total_sessions = EXCLUDED.total_sessions,
        total_alerts = EXCLUDED.total_alerts,
        avg_score = EXCLUDED.avg_score,
        rating = EXCLUDED.rating,
        computed_at = NOW();
END;
$$;



--
-- Name: trg_recompute_on_session(); Type: FUNCTION; Schema: public; Owner: jserrano
--

CREATE FUNCTION public.trg_recompute_on_session() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
    t_id UUID;
BEGIN
    FOR t_id IN SELECT ta.trainer_id FROM trainer_assignments ta WHERE ta.user_id = NEW.user_id
    LOOP
        PERFORM recompute_trainer_rating(t_id);
    END LOOP;
    RETURN NEW;
END;
$$;



SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: _migrations; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public._migrations (
    id integer NOT NULL,
    name character varying(120) NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_by character varying(60) DEFAULT CURRENT_USER
);



--
-- Name: TABLE _migrations; Type: COMMENT; Schema: public; Owner: jserrano
--

COMMENT ON TABLE public._migrations IS 'Historial de migraciones. Cada archivo en database/migrations/ debe registrarse aqui.';


--
-- Name: _migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: jserrano
--

CREATE SEQUENCE public._migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;



--
-- Name: _migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: jserrano
--

ALTER SEQUENCE public._migrations_id_seq OWNED BY public._migrations.id;


--
-- Name: alerts; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public.alerts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    session_id uuid NOT NULL,
    alert_type character varying(20) NOT NULL,
    severity character varying(10) DEFAULT 'medium'::character varying,
    detail text,
    angle integer,
    correction text,
    frame_number integer,
    elapsed_ms integer,
    created_at timestamp with time zone DEFAULT now()
);



--
-- Name: gyms; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public.gyms (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    name character varying(120) NOT NULL,
    address character varying(255),
    phone character varying(30),
    created_at timestamp with time zone DEFAULT now()
);



--
-- Name: realtime_alerts; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public.realtime_alerts (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    trainer_id uuid NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid,
    alert_type character varying(20) NOT NULL,
    detail text,
    read boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now()
);



--
-- Name: sessions; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public.sessions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    exercise character varying(30) NOT NULL,
    session_type character varying(20) DEFAULT 'realtime'::character varying NOT NULL,
    duration integer DEFAULT 0,
    score integer DEFAULT 0,
    knee_alerts integer DEFAULT 0,
    back_alerts integer DEFAULT 0,
    frames_analyzed integer DEFAULT 0,
    resumen text,
    patrones text,
    ejercicios_complementarios jsonb DEFAULT '[]'::jsonb,
    alert_details jsonb DEFAULT '[]'::jsonb,
    filename character varying(255),
    created_at timestamp with time zone DEFAULT now()
);



--
-- Name: trainer_assignments; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public.trainer_assignments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    trainer_id uuid NOT NULL,
    user_id uuid NOT NULL,
    gym_id uuid NOT NULL,
    assigned_at timestamp with time zone DEFAULT now()
);



--
-- Name: trainer_ratings; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public.trainer_ratings (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    trainer_id uuid NOT NULL,
    total_users integer DEFAULT 0,
    total_sessions integer DEFAULT 0,
    total_alerts integer DEFAULT 0,
    avg_score numeric(5,2) DEFAULT 0,
    rating numeric(5,2) DEFAULT 100,
    computed_at timestamp with time zone DEFAULT now()
);



--
-- Name: users; Type: TABLE; Schema: public; Owner: jserrano
--

CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    username character varying(60) NOT NULL,
    email character varying(120) NOT NULL,
    password_hash character varying(255) NOT NULL,
    full_name character varying(120),
    role public.user_role DEFAULT 'user'::public.user_role,
    gym_id uuid,
    avatar_initials character varying(4) DEFAULT 'US'::character varying,
    created_at timestamp with time zone DEFAULT now()
);



--
-- Name: _migrations id; Type: DEFAULT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public._migrations ALTER COLUMN id SET DEFAULT nextval('public._migrations_id_seq'::regclass);


--
-- Name: _migrations _migrations_name_key; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public._migrations
    ADD CONSTRAINT _migrations_name_key UNIQUE (name);


--
-- Name: _migrations _migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public._migrations
    ADD CONSTRAINT _migrations_pkey PRIMARY KEY (id);


--
-- Name: alerts alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_pkey PRIMARY KEY (id);


--
-- Name: gyms gyms_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.gyms
    ADD CONSTRAINT gyms_pkey PRIMARY KEY (id);


--
-- Name: realtime_alerts realtime_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.realtime_alerts
    ADD CONSTRAINT realtime_alerts_pkey PRIMARY KEY (id);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: trainer_assignments trainer_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_assignments
    ADD CONSTRAINT trainer_assignments_pkey PRIMARY KEY (id);


--
-- Name: trainer_assignments trainer_assignments_trainer_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_assignments
    ADD CONSTRAINT trainer_assignments_trainer_id_user_id_key UNIQUE (trainer_id, user_id);


--
-- Name: trainer_ratings trainer_ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_ratings
    ADD CONSTRAINT trainer_ratings_pkey PRIMARY KEY (id);


--
-- Name: trainer_ratings uq_trainer_ratings_trainer; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_ratings
    ADD CONSTRAINT uq_trainer_ratings_trainer UNIQUE (trainer_id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: idx_alerts_session; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_alerts_session ON public.alerts USING btree (session_id);


--
-- Name: idx_realtime_alerts_read; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_realtime_alerts_read ON public.realtime_alerts USING btree (trainer_id, read);


--
-- Name: idx_realtime_alerts_trainer; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_realtime_alerts_trainer ON public.realtime_alerts USING btree (trainer_id);


--
-- Name: idx_sessions_created; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_sessions_created ON public.sessions USING btree (created_at DESC);


--
-- Name: idx_sessions_user; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_sessions_user ON public.sessions USING btree (user_id);


--
-- Name: idx_trainer_assignments_trainer; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_trainer_assignments_trainer ON public.trainer_assignments USING btree (trainer_id);


--
-- Name: idx_trainer_assignments_user; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_trainer_assignments_user ON public.trainer_assignments USING btree (user_id);


--
-- Name: idx_users_gym; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_users_gym ON public.users USING btree (gym_id);


--
-- Name: idx_users_role; Type: INDEX; Schema: public; Owner: jserrano
--

CREATE INDEX idx_users_role ON public.users USING btree (role);


--
-- Name: sessions after_session_insert; Type: TRIGGER; Schema: public; Owner: jserrano
--

CREATE TRIGGER after_session_insert AFTER INSERT ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.trg_recompute_on_session();


--
-- Name: alerts alerts_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.alerts
    ADD CONSTRAINT alerts_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.sessions(id) ON DELETE CASCADE;


--
-- Name: realtime_alerts realtime_alerts_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.realtime_alerts
    ADD CONSTRAINT realtime_alerts_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.sessions(id) ON DELETE SET NULL;


--
-- Name: realtime_alerts realtime_alerts_trainer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.realtime_alerts
    ADD CONSTRAINT realtime_alerts_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: realtime_alerts realtime_alerts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.realtime_alerts
    ADD CONSTRAINT realtime_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: sessions sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: trainer_assignments trainer_assignments_gym_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_assignments
    ADD CONSTRAINT trainer_assignments_gym_id_fkey FOREIGN KEY (gym_id) REFERENCES public.gyms(id) ON DELETE CASCADE;


--
-- Name: trainer_assignments trainer_assignments_trainer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_assignments
    ADD CONSTRAINT trainer_assignments_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: trainer_assignments trainer_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_assignments
    ADD CONSTRAINT trainer_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: trainer_ratings trainer_ratings_trainer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.trainer_ratings
    ADD CONSTRAINT trainer_ratings_trainer_id_fkey FOREIGN KEY (trainer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: users users_gym_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: jserrano
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_gym_id_fkey FOREIGN KEY (gym_id) REFERENCES public.gyms(id) ON DELETE SET NULL;


--
-- PostgreSQL database dump complete
--



SET search_path TO public;
INSERT INTO _migrations(id,name) VALUES(1,'001_baseline');

-- 002_usuario_ampliado.sql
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

-- 003_access_codes.sql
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

-- 004_trainer_requests.sql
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

-- 005_station_tickets.sql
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

-- 006_sessions_v2.sql
-- 006_sessions_v2
SET search_path TO public;
ALTER TABLE sessions ADD COLUMN trainer_id   UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE sessions ADD COLUMN trainer_mode VARCHAR(20) NOT NULL DEFAULT 'assigned'
    CHECK (trainer_mode IN ('assigned','on_duty','unsupervised'));
ALTER TABLE sessions ADD COLUMN source       VARCHAR(20) NOT NULL DEFAULT 'mobile'
    CHECK (source IN ('mobile','station'));
CREATE INDEX idx_sessions_trainer_mode ON sessions(trainer_id, trainer_mode);

INSERT INTO _migrations(id,name) VALUES (6,'006_sessions_v2');

-- 007_trainer_ratings_d2.sql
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

-- 008_renombrar_roles.sql
-- 008_renombrar_roles
SET search_path TO public;
-- Verificar ANTES: role_trainer_req muestra 2 filas con 'trainer'. Si el usuario ya
-- tiene entrenador asignado, sus sesiones NO deben volverse 'unsupervised'.
ALTER TYPE user_role RENAME VALUE 'admin'     TO 'superadmin';
ALTER TYPE user_role RENAME VALUE 'gym_admin' TO 'admin';

INSERT INTO _migrations(id,name) VALUES (8,'008_renombrar_roles');

-- 009_station_pairing.sql
-- R2: emparejamiento persistente y reserva exclusiva por estación.
ALTER TABLE stations
 ADD COLUMN pair_code char(6) UNIQUE CHECK (pair_code ~ '^\d{6}$'),
 ADD COLUMN pair_expires_at timestamptz,
 ADD COLUMN pair_consumed boolean NOT NULL DEFAULT false,
 ADD COLUMN reserved_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
 ADD COLUMN request_id uuid REFERENCES trainer_requests(id) ON DELETE SET NULL,
 ADD COLUMN ticket_id uuid REFERENCES station_tickets(id) ON DELETE SET NULL,
 ADD COLUMN reservation_expires_at timestamptz;
ALTER TABLE trainer_requests ADD COLUMN station_id uuid REFERENCES stations(id);
CREATE UNIQUE INDEX station_one_open_ticket ON station_tickets(station_id)
 WHERE station_id IS NOT NULL AND status IN ('waiting','claimed');
CREATE UNIQUE INDEX station_one_pending_request ON trainer_requests(station_id)
 WHERE station_id IS NOT NULL AND status='pending';
INSERT INTO _migrations(id,name) VALUES(9,'009_station_pairing');

SELECT setval('_migrations_id_seq',(SELECT max(id) FROM _migrations));
COMMIT;
