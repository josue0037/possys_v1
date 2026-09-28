--
-- PostgreSQL database dump
--

\restrict WHgIc0bX7cKbscqCdUkH5VPjeV5bUeXbOd5zpiPX3qTDeec5DINsoZzmP25Fy2u

-- Dumped from database version 18.3
-- Dumped by pg_dump version 18.3

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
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


ALTER TYPE public.user_role OWNER TO jserrano;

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


ALTER FUNCTION public.recompute_trainer_rating(p_trainer_id uuid) OWNER TO jserrano;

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


ALTER FUNCTION public.trg_recompute_on_session() OWNER TO jserrano;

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


ALTER TABLE public._migrations OWNER TO jserrano;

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


ALTER SEQUENCE public._migrations_id_seq OWNER TO jserrano;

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


ALTER TABLE public.alerts OWNER TO jserrano;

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


ALTER TABLE public.gyms OWNER TO jserrano;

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


ALTER TABLE public.realtime_alerts OWNER TO jserrano;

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


ALTER TABLE public.sessions OWNER TO jserrano;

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


ALTER TABLE public.trainer_assignments OWNER TO jserrano;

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


ALTER TABLE public.trainer_ratings OWNER TO jserrano;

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


ALTER TABLE public.users OWNER TO jserrano;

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

\unrestrict WHgIc0bX7cKbscqCdUkH5VPjeV5bUeXbOd5zpiPX3qTDeec5DINsoZzmP25Fy2u

