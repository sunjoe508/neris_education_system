import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const rawDbPath = process.env.NERIS_DB_PATH || './data/neris.db';
const resolvedDbPath = path.resolve(process.cwd(), rawDbPath);
const dbDir = path.dirname(resolvedDbPath);

if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new DatabaseSync(resolvedDbPath);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initializeDatabaseSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS administrative_areas (
      id TEXT PRIMARY KEY,
      level TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      parent_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS roles (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      default_scope_level TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS permissions (
      code TEXT PRIMARY KEY,
      module_key TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role_code TEXT NOT NULL,
      permission_code TEXT NOT NULL,
      PRIMARY KEY (role_code, permission_code),
      FOREIGN KEY (role_code) REFERENCES roles(code) ON DELETE CASCADE,
      FOREIGN KEY (permission_code) REFERENCES permissions(code) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS institutions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      level TEXT NOT NULL,
      gender TEXT NOT NULL,
      county TEXT NOT NULL,
      sub_county TEXT NOT NULL,
      zone TEXT NOT NULL,
      physical_location TEXT NOT NULL,
      contact_email TEXT NOT NULL,
      contact_phone TEXT NOT NULL,
      head_teacher TEXT NOT NULL,
      status TEXT NOT NULL,
      registered_at TEXT NOT NULL,
      is_synthetic INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS institution_history (
      id TEXT PRIMARY KEY,
      institution_id TEXT NOT NULL,
      change_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      changed_at TEXT NOT NULL,
      FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role_code TEXT NOT NULL,
      designation TEXT NOT NULL DEFAULT 'Officer',
      department TEXT NOT NULL,
      scope_level TEXT NOT NULL,
      scope_county TEXT,
      scope_sub_county TEXT,
      scope_zone TEXT,
      scope_institution_id TEXT,
      status TEXT NOT NULL DEFAULT 'pending_verification',
      email_verified INTEGER NOT NULL DEFAULT 0,
      firebase_uid TEXT,
      verification_token_hash TEXT,
      verification_code TEXT,
      verification_expires_at TEXT,
      last_login TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (role_code) REFERENCES roles(code),
      FOREIGN KEY (scope_institution_id) REFERENCES institutions(id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      domain TEXT NOT NULL,
      description TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      reporting_period TEXT NOT NULL,
      freshness_days INTEGER NOT NULL DEFAULT 180,
      classification TEXT NOT NULL,
      verification_status TEXT NOT NULL,
      approval_status TEXT NOT NULL,
      source_system TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      submission_date TEXT NOT NULL,
      last_updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dataset_fields (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL,
      indicator_key TEXT NOT NULL,
      label TEXT NOT NULL,
      definition TEXT NOT NULL,
      data_type TEXT NOT NULL,
      unit TEXT NOT NULL,
      FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS data_records (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL,
      institution_id TEXT NOT NULL,
      indicator_key TEXT NOT NULL,
      value_text TEXT NOT NULL,
      unit TEXT NOT NULL,
      reporting_period TEXT NOT NULL,
      definition TEXT NOT NULL,
      source_type TEXT NOT NULL,
      submitted_by TEXT NOT NULL,
      submitted_at TEXT NOT NULL,
      verified_by TEXT,
      verified_at TEXT,
      is_verified INTEGER NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL,
      freshness_date TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (dataset_id) REFERENCES datasets(id) ON DELETE CASCADE,
      FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS data_requests (
      id TEXT PRIMARY KEY,
      reference_code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      department TEXT NOT NULL,
      owner_user_id TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      purpose TEXT NOT NULL,
      reporting_period TEXT NOT NULL,
      target_scope_json TEXT NOT NULL,
      required_indicators_json TEXT NOT NULL,
      deadline TEXT NOT NULL,
      output_format TEXT NOT NULL,
      classification TEXT NOT NULL,
      access_permissions TEXT NOT NULL,
      status TEXT NOT NULL,
      reuse_summary_json TEXT,
      linked_form_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS form_definitions (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      department TEXT NOT NULL,
      description TEXT NOT NULL,
      data_request_id TEXT,
      created_by TEXT NOT NULL,
      current_version INTEGER NOT NULL DEFAULT 1,
      lifecycle_status TEXT NOT NULL,
      reporting_period TEXT NOT NULL,
      deadline TEXT NOT NULL,
      target_zones_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS form_versions (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      change_summary TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      is_published INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (form_id) REFERENCES form_definitions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS form_fields (
      id TEXT PRIMARY KEY,
      form_version_id TEXT NOT NULL,
      field_key TEXT NOT NULL,
      label TEXT NOT NULL,
      field_type TEXT NOT NULL,
      help_text TEXT,
      required INTEGER NOT NULL DEFAULT 0,
      validation_json TEXT,
      options_json TEXT,
      conditional_json TEXT,
      formula TEXT,
      table_columns_json TEXT,
      indicator_key TEXT,
      sort_order INTEGER NOT NULL,
      FOREIGN KEY (form_version_id) REFERENCES form_versions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS form_assignments (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL,
      form_version_id TEXT NOT NULL,
      institution_id TEXT NOT NULL,
      status TEXT NOT NULL,
      assigned_at TEXT NOT NULL,
      due_date TEXT NOT NULL,
      is_partial_reuse INTEGER NOT NULL DEFAULT 0,
      missing_fields_json TEXT,
      FOREIGN KEY (form_id) REFERENCES form_definitions(id) ON DELETE CASCADE,
      FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS form_submissions (
      id TEXT PRIMARY KEY,
      assignment_id TEXT NOT NULL,
      form_id TEXT NOT NULL,
      form_version_id TEXT NOT NULL,
      institution_id TEXT NOT NULL,
      submitted_by TEXT NOT NULL,
      status TEXT NOT NULL,
      reviewer_comments TEXT,
      submitted_at TEXT NOT NULL,
      reviewed_by TEXT,
      reviewed_at TEXT,
      attachments_json TEXT,
      FOREIGN KEY (assignment_id) REFERENCES form_assignments(id) ON DELETE CASCADE,
      FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS submission_answers (
      id TEXT PRIMARY KEY,
      submission_id TEXT NOT NULL,
      field_key TEXT NOT NULL,
      value_json TEXT NOT NULL,
      FOREIGN KEY (submission_id) REFERENCES form_submissions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      entity_title TEXT NOT NULL,
      current_stage TEXT NOT NULL,
      assigned_role TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      reviewer_name TEXT,
      reviewed_at TEXT,
      decision TEXT NOT NULL,
      comments TEXT NOT NULL,
      history_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL,
      related_module TEXT NOT NULL,
      related_id TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      action TEXT NOT NULL,
      related_record TEXT NOT NULL,
      description TEXT NOT NULL,
      previous_value_json TEXT,
      new_value_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS generated_reports (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      format TEXT NOT NULL,
      reporting_period TEXT NOT NULL,
      data_as_at TEXT NOT NULL,
      sources_text TEXT NOT NULL,
      filters_json TEXT NOT NULL,
      template_version TEXT NOT NULL,
      approval_status TEXT NOT NULL,
      prepared_by TEXT NOT NULL,
      data_request_id TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      updated_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_email_outbox (
      id TEXT PRIMARY KEY,
      recipient_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      delivery_mode TEXT NOT NULL,
      body_preview TEXT NOT NULL,
      verification_code TEXT,
      verification_link TEXT,
      sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_mfa_recovery_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS mfa_challenges (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS security_incidents (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      severity TEXT NOT NULL,
      affected_component TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL,
      containment_actions TEXT,
      remediation TEXT,
      lessons_learned TEXT,
      reported_by TEXT NOT NULL,
      detected_at TEXT NOT NULL,
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS backup_records (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      format TEXT NOT NULL,
      checksum_sha256 TEXT NOT NULL,
      encrypted INTEGER NOT NULL DEFAULT 1,
      size_bytes INTEGER NOT NULL,
      status TEXT NOT NULL,
      restore_tested_at TEXT,
      restore_verified INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS privacy_requests (
      id TEXT PRIMARY KEY,
      request_type TEXT NOT NULL,
      subject_ref TEXT NOT NULL,
      institutional_scope TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      handled_by TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      completed_at TEXT
    );
  `);

  // Safe migrations for pre-existing database files
  const userCols = db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
  const existingColNames = new Set(userCols.map((c) => c.name));
  const missingCols: Array<[string, string]> = [
    ['designation', `TEXT NOT NULL DEFAULT 'Officer'`],
    ['email_verified', `INTEGER NOT NULL DEFAULT 1`],
    ['firebase_uid', `TEXT`],
    ['verification_token_hash', `TEXT`],
    ['verification_code', `TEXT`],
    ['verification_expires_at', `TEXT`],
    ['admin_claimed', `INTEGER NOT NULL DEFAULT 0`],
    ['mfa_enabled', `INTEGER NOT NULL DEFAULT 0`],
    ['mfa_secret_enc', `TEXT`],
    ['mfa_enrolled_at', `TEXT`],
    ['failed_login_attempts', `INTEGER NOT NULL DEFAULT 0`],
    ['locked_until', `TEXT`],
    ['last_failed_login_at', `TEXT`],
    ['last_login_ip', `TEXT`],
  ];
  for (const [col, def] of missingCols) {
    if (!existingColNames.has(col)) {
      db.exec(`ALTER TABLE users ADD COLUMN ${col} ${def};`);
    }
  }

  const auditCols = db.prepare(`PRAGMA table_info(audit_events)`).all() as Array<{ name: string }>;
  const existingAuditCols = new Set(auditCols.map((c) => c.name));
  const missingAuditCols: Array<[string, string]> = [
    ['prev_hash', `TEXT NOT NULL DEFAULT 'GENESIS'`],
    ['event_hash', `TEXT NOT NULL DEFAULT ''`],
    ['ip_address', `TEXT`],
  ];
  for (const [col, def] of missingAuditCols) {
    if (!existingAuditCols.has(col)) {
      db.exec(`ALTER TABLE audit_events ADD COLUMN ${col} ${def};`);
    }
  }

  // Enforce append-only immutability on audit_events at the database trigger layer
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_update
    BEFORE UPDATE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'Audit events are strictly append-only and immutable.');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_events_no_delete
    BEFORE DELETE ON audit_events
    BEGIN
      SELECT RAISE(ABORT, 'Audit events cannot be deleted.');
    END;
  `);

  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_firebase_uid ON users(firebase_uid) WHERE firebase_uid IS NOT NULL;`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_mfa_challenges_expires_at ON mfa_challenges(expires_at);`);
}
