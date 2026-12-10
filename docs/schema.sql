-- NERIS v2.0 PostgreSQL Reference Schema
-- Concept Creator & Originator: Joseph Mungai
-- Guiding Principle: One Trusted Source of Data. Less Repetition. Better Decisions.

CREATE TABLE administrative_areas (
  id VARCHAR(40) PRIMARY KEY,
  level VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  code VARCHAR(40) NOT NULL UNIQUE,
  parent_id VARCHAR(40) REFERENCES administrative_areas(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE roles (
  code VARCHAR(40) PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  default_scope_level VARCHAR(24) NOT NULL
);

CREATE TABLE permissions (
  code VARCHAR(64) PRIMARY KEY,
  module_key VARCHAR(40) NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE role_permissions (
  role_code VARCHAR(40) NOT NULL REFERENCES roles(code) ON DELETE CASCADE,
  permission_code VARCHAR(64) NOT NULL REFERENCES permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_code, permission_code)
);

CREATE TABLE institutions (
  id VARCHAR(40) PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  category VARCHAR(64) NOT NULL,
  level VARCHAR(32) NOT NULL,
  gender VARCHAR(24) NOT NULL,
  county VARCHAR(80) NOT NULL,
  sub_county VARCHAR(80) NOT NULL,
  zone VARCHAR(80) NOT NULL,
  physical_location VARCHAR(180) NOT NULL,
  contact_email VARCHAR(140) NOT NULL,
  contact_phone VARCHAR(40) NOT NULL,
  head_teacher VARCHAR(120) NOT NULL,
  status VARCHAR(32) NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_synthetic BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE users (
  id VARCHAR(40) PRIMARY KEY,
  full_name VARCHAR(140) NOT NULL,
  email VARCHAR(140) NOT NULL UNIQUE,
  username VARCHAR(80) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role_code VARCHAR(40) NOT NULL REFERENCES roles(code),
  department VARCHAR(120) NOT NULL,
  scope_level VARCHAR(24) NOT NULL,
  scope_county VARCHAR(80),
  scope_sub_county VARCHAR(80),
  scope_zone VARCHAR(80),
  scope_institution_id VARCHAR(40) REFERENCES institutions(id),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  last_login TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE datasets (
  id VARCHAR(40) PRIMARY KEY,
  code VARCHAR(40) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  domain VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  owner_user_id VARCHAR(40) NOT NULL REFERENCES users(id),
  owner_name VARCHAR(140) NOT NULL,
  reporting_period VARCHAR(20) NOT NULL,
  freshness_days INTEGER NOT NULL DEFAULT 180,
  classification VARCHAR(32) NOT NULL,
  verification_status VARCHAR(32) NOT NULL,
  approval_status VARCHAR(32) NOT NULL,
  source_system VARCHAR(120) NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  submission_date TIMESTAMPTZ NOT NULL,
  last_updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE dataset_fields (
  id VARCHAR(40) PRIMARY KEY,
  dataset_id VARCHAR(40) NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  indicator_key VARCHAR(80) NOT NULL,
  label VARCHAR(160) NOT NULL,
  definition TEXT NOT NULL,
  data_type VARCHAR(32) NOT NULL,
  unit VARCHAR(64) NOT NULL
);

CREATE TABLE data_records (
  id VARCHAR(40) PRIMARY KEY,
  dataset_id VARCHAR(40) NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
  institution_id VARCHAR(40) NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  indicator_key VARCHAR(80) NOT NULL,
  value_text TEXT NOT NULL,
  unit VARCHAR(64) NOT NULL,
  reporting_period VARCHAR(20) NOT NULL,
  definition TEXT NOT NULL,
  source_type VARCHAR(40) NOT NULL,
  submitted_by VARCHAR(140) NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL,
  verified_by VARCHAR(140),
  verified_at TIMESTAMPTZ,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  approval_status VARCHAR(32) NOT NULL,
  freshness_date DATE NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX idx_records_lookup ON data_records(institution_id, indicator_key, reporting_period);
CREATE INDEX idx_audit_created ON audit_events(created_at DESC);
