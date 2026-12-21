-- ZanstExam Supabase Schema (All tables prefixed with exam_)
-- Run this script in your Supabase Dashboard -> SQL Editor if setting up a fresh database.

CREATE TABLE IF NOT EXISTS public.exam_academic_years (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.exam_departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  head_name TEXT NOT NULL,
  institution_level TEXT
);

ALTER TABLE public.exam_departments ADD COLUMN IF NOT EXISTS institution_level TEXT;

CREATE TABLE IF NOT EXISTS public.exam_stages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES public.exam_departments(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS public.exam_sections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES public.exam_departments(id) ON DELETE CASCADE,
  stage_id TEXT NOT NULL REFERENCES public.exam_stages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS public.exam_subjects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  department_id TEXT NOT NULL REFERENCES public.exam_departments(id) ON DELETE CASCADE,
  stage_id TEXT,
  academic_year_id TEXT NOT NULL REFERENCES public.exam_academic_years(id) ON DELETE CASCADE
);

ALTER TABLE public.exam_subjects ADD COLUMN IF NOT EXISTS stage_id TEXT;

CREATE TABLE IF NOT EXISTS public.exam_users (
  id TEXT PRIMARY KEY,
  uid TEXT UNIQUE,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student')),
  is_main_admin BOOLEAN NOT NULL DEFAULT FALSE,
  department_id TEXT,
  stage_id TEXT,
  section_id TEXT,
  academic_year_id TEXT,
  assigned_subject_ids JSONB,
  assigned_stage_ids JSONB,
  assigned_section_ids JSONB,
  student_code TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  password_hash TEXT,
  encrypted_vault_password TEXT,
  created_at TEXT NOT NULL
);

ALTER TABLE public.exam_users ADD COLUMN IF NOT EXISTS stage_id TEXT;
ALTER TABLE public.exam_users ADD COLUMN IF NOT EXISTS section_id TEXT;
ALTER TABLE public.exam_users ADD COLUMN IF NOT EXISTS assigned_stage_ids JSONB;
ALTER TABLE public.exam_users ADD COLUMN IF NOT EXISTS assigned_section_ids JSONB;

CREATE TABLE IF NOT EXISTS public.exam_questions (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  type TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  points DOUBLE PRECISION NOT NULL DEFAULT 2,
  stem TEXT NOT NULL,
  image_url TEXT,
  options JSONB,
  correct_option_ids JSONB,
  correct_boolean BOOLEAN,
  accepted_answers JSONB,
  matching_pairs JSONB,
  rubric JSONB,
  explanation TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS public.exam_exams (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  assessment_type TEXT NOT NULL DEFAULT 'exam',
  subject_id TEXT NOT NULL,
  department_id TEXT NOT NULL DEFAULT '',
  target_stage_id TEXT,
  target_section_ids JSONB,
  academic_year_id TEXT NOT NULL DEFAULT '',
  teacher_id TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  passing_score_percent DOUBLE PRECISION NOT NULL DEFAULT 50,
  attempt_limit INTEGER NOT NULL DEFAULT 1,
  negative_marking_penalty DOUBLE PRECISION NOT NULL DEFAULT 0,
  available_from TEXT NOT NULL,
  available_until TEXT NOT NULL,
  max_violations INTEGER NOT NULL DEFAULT 3,
  shuffle_questions BOOLEAN NOT NULL DEFAULT FALSE,
  shuffle_options BOOLEAN NOT NULL DEFAULT FALSE,
  selection_mode TEXT NOT NULL DEFAULT 'fixed',
  question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  pool_config JSONB,
  results_released BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'published',
  created_at TEXT NOT NULL
);

ALTER TABLE public.exam_exams ADD COLUMN IF NOT EXISTS target_stage_id TEXT;
ALTER TABLE public.exam_exams ADD COLUMN IF NOT EXISTS target_section_ids JSONB;

CREATE TABLE IF NOT EXISTS public.exam_submissions (
  id TEXT PRIMARY KEY,
  exam_id TEXT NOT NULL REFERENCES public.exam_exams(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES public.exam_users(id) ON DELETE CASCADE,
  attempt_number INTEGER NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  submitted_at TEXT,
  last_synced_at TEXT NOT NULL,
  ordered_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  option_order_map JSONB NOT NULL DEFAULT '{}'::jsonb,
  answers JSONB NOT NULL DEFAULT '{}'::jsonb,
  flagged_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  violations JSONB NOT NULL DEFAULT '[]'::jsonb,
  auto_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  manual_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  max_possible_score DOUBLE PRECISION NOT NULL DEFAULT 0,
  percentage DOUBLE PRECISION NOT NULL DEFAULT 0,
  passed BOOLEAN NOT NULL DEFAULT FALSE,
  manual_grades JSONB NOT NULL DEFAULT '{}'::jsonb,
  auto_submitted_reason TEXT
);

CREATE TABLE IF NOT EXISTS public.exam_audit_logs (
  id TEXT PRIMARY KEY,
  timestamp TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  category TEXT NOT NULL,
  target TEXT NOT NULL,
  details TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_exam_questions_subject ON public.exam_questions(subject_id);
CREATE INDEX IF NOT EXISTS idx_exam_exams_subject ON public.exam_exams(subject_id);
CREATE INDEX IF NOT EXISTS idx_exam_submissions_exam_student ON public.exam_submissions(exam_id, student_id);
CREATE INDEX IF NOT EXISTS idx_exam_audit_timestamp ON public.exam_audit_logs(timestamp DESC);

ALTER TABLE public.exam_academic_years ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_stages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_audit_logs ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON TABLE
  public.exam_academic_years,
  public.exam_departments,
  public.exam_stages,
  public.exam_sections,
  public.exam_subjects,
  public.exam_users,
  public.exam_questions,
  public.exam_exams,
  public.exam_submissions,
  public.exam_audit_logs
TO service_role;
