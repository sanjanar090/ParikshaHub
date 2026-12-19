--
-- PostgreSQL database dump
--

\restrict VdssfHvw7RhqcRHar2Fx3vZE8lrW5kpkfVr50HIDDXa1r4BSgNgqDwmLzbaK7S2

-- Dumped from database version 16.16 (Debian 16.16-1.pgdg13+1)
-- Dumped by pg_dump version 16.16 (Debian 16.16-1.pgdg13+1)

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
-- Name: prevent_answer_key_modification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_answer_key_modification() RETURNS trigger
    LANGUAGE plpgsql
    AS $$BEGIN
    RAISE EXCEPTION 'Answer keys are immutable. Create a new version instead.';
END;$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: Application; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Application" (
    id text NOT NULL,
    name text NOT NULL,
    dob timestamp(3) without time zone NOT NULL,
    email text NOT NULL,
    mobile text NOT NULL,
    districts text[],
    accessibility boolean DEFAULT false NOT NULL,
    status text DEFAULT 'RECEIVED'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone NOT NULL
);


--
-- Name: answer_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.answer_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version character varying(100) NOT NULL,
    questions jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: candidate_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.candidate_allocations (
    id bigint NOT NULL,
    application_id text NOT NULL,
    centre_id bigint NOT NULL,
    shift_id text NOT NULL,
    seat_number integer NOT NULL,
    allocated_district text NOT NULL,
    accessibility_required boolean DEFAULT false NOT NULL,
    allocated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: candidate_allocations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.candidate_allocations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: candidate_allocations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.candidate_allocations_id_seq OWNED BY public.candidate_allocations.id;


--
-- Name: examination_centres; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.examination_centres (
    id bigint NOT NULL,
    centre_name text NOT NULL,
    district text NOT NULL,
    shift_id text NOT NULL,
    capacity integer NOT NULL,
    accessibility_capacity integer DEFAULT 0 NOT NULL,
    CONSTRAINT examination_centres_capacity_check CHECK ((capacity > 0)),
    CONSTRAINT examination_centres_check CHECK (((accessibility_capacity >= 0) AND (accessibility_capacity <= capacity)))
);


--
-- Name: examination_centres_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.examination_centres_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: examination_centres_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.examination_centres_id_seq OWNED BY public.examination_centres.id;


--
-- Name: examination_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.examination_records (
    id bigint NOT NULL,
    application_id text NOT NULL,
    candidate_name text NOT NULL,
    email text NOT NULL,
    district_preferences jsonb NOT NULL,
    accessibility_required boolean DEFAULT false NOT NULL,
    application_event_id text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: examination_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.examination_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: examination_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.examination_records_id_seq OWNED BY public.examination_records.id;


--
-- Name: normalisation_configs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.normalisation_configs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    version character varying(50) NOT NULL,
    shift_id character varying(100) NOT NULL,
    shift_mean numeric(10,4) NOT NULL,
    shift_std_dev numeric(10,4) NOT NULL,
    overall_mean numeric(10,4) NOT NULL,
    overall_std_dev numeric(10,4) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT positive_overall_std_dev CHECK ((overall_std_dev > (0)::numeric)),
    CONSTRAINT positive_shift_std_dev CHECK ((shift_std_dev > (0)::numeric))
);


--
-- Name: scoring_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scoring_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scoring_job_id uuid NOT NULL,
    candidate_id character varying(150) NOT NULL,
    answer_key_version character varying(100) NOT NULL,
    score numeric(10,2) NOT NULL,
    correct integer NOT NULL,
    wrong integer NOT NULL,
    unanswered integer NOT NULL,
    scoring_version character varying(50) NOT NULL,
    scored_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    normalisation_version character varying(50) DEFAULT 'normalisation-v1'::character varying NOT NULL,
    raw_score numeric(10,2),
    normalised_score numeric(10,2),
    shift_id character varying(100),
    shift_mean numeric(10,4),
    shift_std_dev numeric(10,4),
    overall_mean numeric(10,4),
    overall_std_dev numeric(10,4)
);


--
-- Name: scoring_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scoring_jobs (
    id uuid NOT NULL,
    request_id character varying(150) NOT NULL,
    candidate_id character varying(150) NOT NULL,
    answer_key_version character varying(100) NOT NULL,
    answers jsonb NOT NULL,
    status character varying(30) DEFAULT 'PENDING'::character varying NOT NULL,
    score numeric(10,2),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    revision_of_job_id uuid,
    revision_number integer DEFAULT 1 NOT NULL,
    revision_reason text,
    shift_id character varying(100),
    normalisation_version character varying(50) DEFAULT 'normalisation-v1'::character varying NOT NULL,
    normalised_score numeric(10,2)
);


--
-- Name: candidate_allocations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_allocations ALTER COLUMN id SET DEFAULT nextval('public.candidate_allocations_id_seq'::regclass);


--
-- Name: examination_centres id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.examination_centres ALTER COLUMN id SET DEFAULT nextval('public.examination_centres_id_seq'::regclass);


--
-- Name: examination_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.examination_records ALTER COLUMN id SET DEFAULT nextval('public.examination_records_id_seq'::regclass);


--
-- Name: Application Application_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Application"
    ADD CONSTRAINT "Application_pkey" PRIMARY KEY (id);


--
-- Name: answer_keys answer_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.answer_keys
    ADD CONSTRAINT answer_keys_pkey PRIMARY KEY (id);


--
-- Name: answer_keys answer_keys_version_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.answer_keys
    ADD CONSTRAINT answer_keys_version_key UNIQUE (version);


--
-- Name: candidate_allocations candidate_allocations_application_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_allocations
    ADD CONSTRAINT candidate_allocations_application_id_key UNIQUE (application_id);


--
-- Name: candidate_allocations candidate_allocations_centre_id_shift_id_seat_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_allocations
    ADD CONSTRAINT candidate_allocations_centre_id_shift_id_seat_number_key UNIQUE (centre_id, shift_id, seat_number);


--
-- Name: candidate_allocations candidate_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_allocations
    ADD CONSTRAINT candidate_allocations_pkey PRIMARY KEY (id);


--
-- Name: examination_centres examination_centres_centre_name_shift_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.examination_centres
    ADD CONSTRAINT examination_centres_centre_name_shift_id_key UNIQUE (centre_name, shift_id);


--
-- Name: examination_centres examination_centres_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.examination_centres
    ADD CONSTRAINT examination_centres_pkey PRIMARY KEY (id);


--
-- Name: examination_records examination_records_application_event_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.examination_records
    ADD CONSTRAINT examination_records_application_event_id_key UNIQUE (application_event_id);


--
-- Name: examination_records examination_records_application_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.examination_records
    ADD CONSTRAINT examination_records_application_id_key UNIQUE (application_id);


--
-- Name: examination_records examination_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.examination_records
    ADD CONSTRAINT examination_records_pkey PRIMARY KEY (id);


--
-- Name: normalisation_configs normalisation_config_version_shift_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.normalisation_configs
    ADD CONSTRAINT normalisation_config_version_shift_unique UNIQUE (version, shift_id);


--
-- Name: normalisation_configs normalisation_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.normalisation_configs
    ADD CONSTRAINT normalisation_configs_pkey PRIMARY KEY (id);


--
-- Name: scoring_audit scoring_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scoring_audit
    ADD CONSTRAINT scoring_audit_pkey PRIMARY KEY (id);


--
-- Name: scoring_audit scoring_audit_revision_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scoring_audit
    ADD CONSTRAINT scoring_audit_revision_unique UNIQUE (scoring_job_id, answer_key_version, scoring_version, normalisation_version);


--
-- Name: scoring_jobs scoring_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scoring_jobs
    ADD CONSTRAINT scoring_jobs_pkey PRIMARY KEY (id);


--
-- Name: scoring_jobs scoring_jobs_request_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scoring_jobs
    ADD CONSTRAINT scoring_jobs_request_id_key UNIQUE (request_id);


--
-- Name: Application_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Application_email_key" ON public."Application" USING btree (email);


--
-- Name: idx_scoring_jobs_revision; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_scoring_jobs_revision ON public.scoring_jobs USING btree (revision_of_job_id);


--
-- Name: answer_keys answer_keys_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER answer_keys_immutable BEFORE DELETE OR UPDATE ON public.answer_keys FOR EACH ROW EXECUTE FUNCTION public.prevent_answer_key_modification();


--
-- Name: candidate_allocations candidate_allocations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_allocations
    ADD CONSTRAINT candidate_allocations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.examination_records(application_id);


--
-- Name: candidate_allocations candidate_allocations_centre_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.candidate_allocations
    ADD CONSTRAINT candidate_allocations_centre_id_fkey FOREIGN KEY (centre_id) REFERENCES public.examination_centres(id);


--
-- Name: scoring_audit scoring_audit_scoring_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scoring_audit
    ADD CONSTRAINT scoring_audit_scoring_job_id_fkey FOREIGN KEY (scoring_job_id) REFERENCES public.scoring_jobs(id);


--
-- Name: scoring_jobs scoring_jobs_revision_of_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scoring_jobs
    ADD CONSTRAINT scoring_jobs_revision_of_job_id_fkey FOREIGN KEY (revision_of_job_id) REFERENCES public.scoring_jobs(id);


--
-- PostgreSQL database dump complete
--

\unrestrict VdssfHvw7RhqcRHar2Fx3vZE8lrW5kpkfVr50HIDDXa1r4BSgNgqDwmLzbaK7S2

