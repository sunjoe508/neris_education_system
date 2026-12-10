import { db } from './db.ts';
import { computeAuditHash, hashPassword, verifyPassword } from './auth.ts';

export function seedDatabaseIfEmpty(): void {
  const existingUsers = db.prepare(`SELECT COUNT(*) AS cnt FROM users`).get() as { cnt: number };
  if (existingUsers.cnt > 0) return;

  const now = '2026-12-10T08:00:00.000Z';

  // 1. Administrative Areas (Kenya -> Kirinyaga County -> Kirinyaga East -> 4 Pilot Zones)
  const areas = [
    ['AREA-KE', 'National', 'Kenya', 'KE', null],
    ['AREA-KIR', 'County', 'Kirinyaga County', 'KE-20', 'AREA-KE'],
    ['AREA-KIR-E', 'Sub-County', 'Kirinyaga East', 'KE-20-E', 'AREA-KIR'],
    ['AREA-KAB', 'Zone', 'Kabare', 'KE-20-E-KAB', 'AREA-KIR-E'],
    ['AREA-BAR', 'Zone', 'Baragwi', 'KE-20-E-BAR', 'AREA-KIR-E'],
    ['AREA-NGA', 'Zone', 'Ngariama', 'KE-20-E-NGA', 'AREA-KIR-E'],
    ['AREA-KIA', 'Zone', 'Kianyaga', 'KE-20-E-KIA', 'AREA-KIR-E'],
  ];
  const insertArea = db.prepare(
    `INSERT INTO administrative_areas (id, level, name, code, parent_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const a of areas) insertArea.run(...a, now);

  // 2. Roles
  const roles = [
    ['SYSTEM_ADMIN', 'System Administrator', 'Full system configuration, user management, and governance administration', 'national'],
    ['NATIONAL_OFFICER', 'National Officer', 'Authorised national-level data requests, repository access, and oversight', 'national'],
    ['COUNTY_OFFICER', 'County Officer', 'Approved county-level coordination, approvals, and reporting', 'county'],
    ['SUB_COUNTY_OFFICER', 'Sub-County Officer', 'Sub-County operational planning, form distribution, and verification', 'sub_county'],
    ['ZONAL_OFFICER', 'Zonal Officer', 'Assigned zone-level institution oversight and submission review', 'zone'],
    ['SCHOOL_USER', 'School User', 'Own institution assigned forms, drafts, attachments, and submissions', 'institution'],
    ['DATA_STEWARD', 'Data Steward', 'Indicator definitions, data quality verification, and reuse governance', 'national'],
    ['AUDITOR', 'Auditor', 'Strictly read-only access to permitted audit trails and activity records', 'national'],
  ];
  const insertRole = db.prepare(
    `INSERT INTO roles (code, name, description, default_scope_level) VALUES (?, ?, ?, ?)`
  );
  for (const r of roles) insertRole.run(...r);

  // 3. Permissions
  const permissions = [
    ['dashboard.view', 'dashboard', 'View Overview Dashboard'],
    ['institutions.view', 'institutions', 'View institutions within geographical scope'],
    ['institutions.manage', 'institutions', 'Register, edit, and import institutions'],
    ['repository.view', 'repository', 'Search and explore central repository datasets'],
    ['repository.verify', 'repository', 'Verify and govern dataset quality and definitions'],
    ['requests.view', 'requests', 'View data requests'],
    ['requests.create', 'requests', 'Create and publish data requests'],
    ['reuse.run', 'reuse_engine', 'Run and review Data Reuse Engine assessments'],
    ['forms.view', 'form_builder', 'View form definitions'],
    ['forms.build', 'form_builder', 'Build, edit, version, and publish forms'],
    ['portal.submit', 'school_portal', 'Complete and submit school forms'],
    ['excel.use', 'excel', 'Download Excel templates, validate, and bulk import'],
    ['analytics.view', 'analytics', 'View reporting and analytics dashboards'],
    ['documents.generate', 'documents', 'Generate XLSX, DOCX, PDF, and PPTX reports'],
    ['approvals.view', 'approvals', 'View approval queues'],
    ['approvals.decide', 'approvals', 'Approve, return, or reject workflow items'],
    ['notifications.view', 'notifications', 'View notifications'],
    ['audit.view', 'audit', 'View immutable audit trail'],
    ['users.manage', 'users', 'Manage users, roles, and geographical scopes'],
    ['settings.manage', 'settings', 'Configure system settings and metadata'],
  ];
  const insertPerm = db.prepare(
    `INSERT INTO permissions (code, module_key, description) VALUES (?, ?, ?)`
  );
  for (const p of permissions) insertPerm.run(...p);

  const rolePermMap: Record<string, string[]> = {
    SYSTEM_ADMIN: permissions.map((p) => p[0]),
    NATIONAL_OFFICER: [
      'dashboard.view', 'institutions.view', 'institutions.manage', 'repository.view',
      'requests.view', 'requests.create', 'reuse.run', 'forms.view', 'forms.build',
      'excel.use', 'analytics.view', 'documents.generate', 'approvals.view',
      'approvals.decide', 'notifications.view',
    ],
    COUNTY_OFFICER: [
      'dashboard.view', 'institutions.view', 'institutions.manage', 'repository.view',
      'requests.view', 'requests.create', 'reuse.run', 'forms.view', 'forms.build',
      'excel.use', 'analytics.view', 'documents.generate', 'approvals.view',
      'approvals.decide', 'notifications.view',
    ],
    SUB_COUNTY_OFFICER: [
      'dashboard.view', 'institutions.view', 'institutions.manage', 'repository.view',
      'requests.view', 'requests.create', 'reuse.run', 'forms.view', 'forms.build',
      'excel.use', 'analytics.view', 'documents.generate', 'approvals.view',
      'approvals.decide', 'notifications.view',
    ],
    ZONAL_OFFICER: [
      'dashboard.view', 'institutions.view', 'repository.view', 'requests.view',
      'reuse.run', 'forms.view', 'excel.use', 'analytics.view', 'documents.generate',
      'approvals.view', 'approvals.decide', 'notifications.view',
    ],
    SCHOOL_USER: [
      'dashboard.view', 'institutions.view', 'portal.submit', 'excel.use', 'notifications.view',
    ],
    DATA_STEWARD: [
      'dashboard.view', 'institutions.view', 'repository.view', 'repository.verify',
      'requests.view', 'reuse.run', 'forms.view', 'analytics.view', 'documents.generate',
      'approvals.view', 'approvals.decide', 'notifications.view',
    ],
    AUDITOR: [
      'dashboard.view', 'institutions.view', 'repository.view', 'requests.view',
      'analytics.view', 'approvals.view', 'notifications.view', 'audit.view',
    ],
  };

  const insertRolePerm = db.prepare(
    `INSERT INTO role_permissions (role_code, permission_code) VALUES (?, ?)`
  );
  for (const [rc, perms] of Object.entries(rolePermMap)) {
    for (const p of perms) insertRolePerm.run(rc, p);
  }

  // 4. Synthetic Institutions in Kirinyaga East Sub-County (4 Zones)
  const institutions = [
    ['INST-001', 'KE-KIR-E-001', 'Kabare Mixed Secondary School (Synthetic)', 'Public Secondary', 'Secondary', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Kabare', 'Kabare Market Road', 'info@kabare-sec.synthetic.edu', '+254 700 101 001', 'Mr. Samuel Wachira', 'Active'],
    ['INST-002', 'KE-KIR-E-002', 'Kagumo-ini Girls Secondary (Synthetic)', 'Public Secondary', 'Secondary', 'Girls', 'Kirinyaga County', 'Kirinyaga East', 'Kabare', 'Kagumo-ini Ridge', 'admin@kagumoini-girls.synthetic.edu', '+254 700 101 002', 'Mrs. Grace Nyawira', 'Active'],
    ['INST-003', 'KE-KIR-E-003', 'Kabare Comprehensive Junior School (Synthetic)', 'Junior School', 'Junior', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Kabare', 'Kabare Town Centre', 'head@kabare-js.synthetic.edu', '+254 700 101 003', 'Mr. Peter Muriithi', 'Active'],
    ['INST-004', 'KE-KIR-E-004', 'Baragwi High School (Synthetic)', 'Public Secondary', 'Secondary', 'Boys', 'Kirinyaga County', 'Kirinyaga East', 'Baragwi', 'Baragwi Junction', 'principal@baragwi-high.synthetic.edu', '+254 700 101 004', 'Mr. David Kariuki', 'Active'],
    ['INST-005', 'KE-KIR-E-005', 'Karia Junior & Primary School (Synthetic)', 'Junior School', 'Junior', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Baragwi', 'Karia Trading Centre', 'info@karia-js.synthetic.edu', '+254 700 101 005', 'Mrs. Margaret Wanjiku', 'Active'],
    ['INST-006', 'KE-KIR-E-006', 'Githure Vocational & Secondary (Synthetic)', 'Public Secondary', 'Secondary', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Baragwi', 'Githure Estate', 'office@githure.synthetic.edu', '+254 700 101 006', 'Mr. Benson Murage', 'Active'],
    ['INST-007', 'KE-KIR-E-007', 'Ngariama Secondary School (Synthetic)', 'Public Secondary', 'Secondary', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Ngariama', 'Ngariama Valley', 'info@ngariama-sec.synthetic.edu', '+254 700 101 007', 'Mrs. Beatrice Muthoni', 'Active'],
    ['INST-008', 'KE-KIR-E-008', 'Kiamutugu Junior School (Synthetic)', 'Junior School', 'Junior', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Ngariama', 'Kiamutugu Centre', 'head@kiamutugu-js.synthetic.edu', '+254 700 101 008', 'Mr. John Kinyua', 'Active'],
    ['INST-009', 'KE-KIR-E-009', 'Rungeto Comprehensive School (Synthetic)', 'Public Primary', 'Primary', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Ngariama', 'Rungeto Coffee Belt', 'info@rungeto-pri.synthetic.edu', '+254 700 101 009', 'Mrs. Esther Njeri', 'Active'],
    ['INST-010', 'KE-KIR-E-010', 'Kianyaga Day Secondary School (Synthetic)', 'Public Secondary', 'Secondary', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Kianyaga', 'Kianyaga Town', 'admin@kianyaga-day.synthetic.edu', '+254 700 101 010', 'Mr. Francis Mwangi', 'Active'],
    ['INST-011', 'KE-KIR-E-011', 'Kianyaga Polytechnic & Vocational (Synthetic)', 'Vocational Training', 'TVET', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Kianyaga', 'Kianyaga Industrial Park', 'registrar@kianyaga-tvet.synthetic.edu', '+254 700 101 011', 'Eng. Lucy Wangui', 'Active'],
    ['INST-012', 'KE-KIR-E-012', 'Rukenya Junior School (Synthetic)', 'Junior School', 'Junior', 'Mixed', 'Kirinyaga County', 'Kirinyaga East', 'Kianyaga', 'Rukenya Ward', 'head@rukenya-js.synthetic.edu', '+254 700 101 012', 'Mr. Patrick Kamau', 'Pending Verification'],
  ];

  const insertInst = db.prepare(
    `INSERT INTO institutions (id, code, name, category, level, gender, county, sub_county, zone, physical_location, contact_email, contact_phone, head_teacher, status, registered_at, is_synthetic)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  );
  const insertInstHist = db.prepare(
    `INSERT INTO institution_history (id, institution_id, change_type, summary, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (let i = 0; i < institutions.length; i++) {
    const inst = institutions[i];
    insertInst.run(...inst, '2026-01-15T09:00:00.000Z');
    insertInstHist.run(`IH-${i + 1}`, inst[0], 'Registration', `Synthetic pilot profile registered for ${inst[2]} in ${inst[8]} Zone.`, 'System Administrator', '2026-01-15T09:00:00.000Z');
  }

  // 5. System Administrator Account Only (All other roles must self-register with valid email confirmation)
  const envAdminPass = process.env.NERIS_ADMIN_PASSWORD?.trim();
  const adminPassHash = envAdminPass ? hashPassword(envAdminPass) : '!UNCLAIMED_SETUP_REQUIRED';
  const adminClaimed = envAdminPass ? 1 : 0;
  db.prepare(
    `INSERT INTO users (id, full_name, email, username, password_hash, role_code, designation, department, scope_level, scope_county, scope_sub_county, scope_zone, scope_institution_id, status, email_verified, admin_claimed, last_login, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?)`
  ).run(
    'USR-ADMIN',
    'Joseph Mungai (System Admin)',
    'admin@neris.demo',
    'sysadmin',
    adminPassHash,
    'SYSTEM_ADMIN',
    'System Administrator',
    'NERIS Governance & Architecture',
    'national',
    null,
    null,
    null,
    null,
    adminClaimed,
    now,
    '2026-01-10T08:00:00.000Z'
  );

  // 6. Central Data Repository Datasets & Fields
  const datasets = [
    ['DS-ICT-2026', 'NERIS-DS-001', '2026 Kirinyaga East ICT & Lab Readiness Baseline', 'ICT Connectivity', 'Verified baseline of school computer labs, functional computers, internet connectivity, and power backup.', 'USR-STW', 'Miriam Akinyi', '2026', 180, 'Internal', 'Verified', 'Approved', 'NERIS Pilot Survey Form v1', 2, '2026-10-18T10:30:00.000Z', '2026-11-15T14:20:00.000Z'],
    ['DS-ENR-2026', 'NERIS-DS-002', '2026 Term 3 Student Enrolment & Grade 10 Transition', 'Enrolment', 'Official headcount by gender, grade band, and special needs enrolment across Kirinyaga East.', 'USR-SUB', 'Evelyn Muthoni', '2026', 120, 'Internal', 'Verified', 'Approved', 'Term 3 Enrolment Return', 1, '2026-10-05T09:15:00.000Z', '2026-10-22T11:00:00.000Z'],
    ['DS-INF-2025', 'NERIS-DS-003', '2025 Physical Infrastructure & Classroom Capacity', 'Infrastructure', 'Classroom counts, laboratory status, sanitation ratios, and water access records.', 'USR-CTY', 'Daniel Njoroge', '2025', 180, 'Internal', 'Verified', 'Approved', 'County Infrastructure Audit', 3, '2025-11-12T16:00:00.000Z', '2025-11-28T09:45:00.000Z'],
    ['DS-STF-2026', 'NERIS-DS-004', '2026 Teaching & Technical Staffing Establishment', 'Staffing', 'TSC & BOM teaching staff establishment, STEM specialists, and ICT lab technicians.', 'USR-SUB', 'Evelyn Muthoni', '2026', 180, 'Restricted', 'Verified', 'Approved', 'Sub-County Staffing Return', 1, '2026-09-20T08:40:00.000Z', '2026-10-02T13:10:00.000Z'],
    ['DS-TXT-2026', 'NERIS-DS-005', '2026 Textbook & Learning Resource Distribution', 'Learning Resources', 'Core textbook-to-learner ratios for STEM, Languages, and Grade 10 preparedness.', 'USR-ZONE', 'Patrick Irungu', '2026', 90, 'Internal', 'Pending Verification', 'Pending Approval', 'Zonal Textbook Return', 1, '2026-11-25T15:00:00.000Z', '2026-12-01T10:05:00.000Z'],
    ['DS-EXM-2026', 'NERIS-DS-006', '2026 Examination Centre Readiness & Administration', 'Examinations', 'Assessment centre administrative readiness, secure storage rooms, and candidate counts.', 'USR-NAT', 'Dr. Catherine Wanjiru', '2026', 180, 'Restricted', 'Verified', 'Approved', 'Assessment Admin Register', 1, '2026-09-10T11:20:00.000Z', '2026-09-18T16:40:00.000Z'],
  ];
  const insertDataset = db.prepare(
    `INSERT INTO datasets (id, code, name, domain, description, owner_user_id, owner_name, reporting_period, freshness_days, classification, verification_status, approval_status, source_system, version, submission_date, last_updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const d of datasets) insertDataset.run(...d);

  const datasetFields = [
    ['DF-1', 'DS-ICT-2026', 'computer_lab_available', 'Computer Laboratory Available', 'Indicates whether the institution has at least one dedicated functional computer laboratory.', 'boolean', 'Boolean (Yes/No)'],
    ['DF-2', 'DS-ICT-2026', 'functional_computers', 'Functional Computers Count', 'Total count of working desktop and laptop computers available for learner instruction.', 'integer', 'Units'],
    ['DF-3', 'DS-ICT-2026', 'internet_connected', 'Active Internet Connectivity', 'Indicates active broadband, fibre, or fixed LTE internet connection at the institution.', 'boolean', 'Boolean (Yes/No)'],
    ['DF-4', 'DS-ICT-2026', 'internet_bandwidth_mbps', 'Internet Bandwidth Speed', 'Measured symmetrical or download bandwidth capacity available to the school.', 'decimal', 'Mbps'],
    ['DF-5', 'DS-ENR-2026', 'total_enrolment', 'Total Student Enrolment', 'Total active enrolled learners across all grades/forms.', 'integer', 'Learners'],
    ['DF-6', 'DS-INF-2025', 'permanent_classrooms', 'Permanent Classrooms', 'Number of structurally sound permanent classrooms.', 'integer', 'Rooms'],
    ['DF-7', 'DS-STF-2026', 'ict_teachers_count', 'ICT & STEM Teachers', 'Number of qualified teachers handling Computer Studies or STEM ICT.', 'integer', 'Staff'],
    ['DF-8', 'DS-TXT-2026', 'textbook_learner_ratio', 'Core Textbook Ratio', 'Average number of core textbooks per learner.', 'decimal', 'Ratio'],
    ['DF-9', 'DS-EXM-2026', 'exam_centre_compliant', 'Examination Storage Compliant', 'Confirmation of lockable secure storage room for assessment administration.', 'boolean', 'Boolean (Yes/No)'],
  ];
  const insertField = db.prepare(
    `INSERT INTO dataset_fields (id, dataset_id, indicator_key, label, definition, data_type, unit) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const f of datasetFields) insertField.run(...f);

  // 7. Data Records — Engineered to demonstrate ALL 8 Data Reuse Engine statuses clearly!
  // Let's populate ICT Connectivity records across institutions with varying freshness, verification, units, and periods:
  // INST-001 (Kabare Mixed Sec): Fresh, Verified, Approved, 2026 -> REUSABLE
  // INST-002 (Kagumo-ini Girls): Fresh, Verified, Approved, 2026 -> REUSABLE
  // INST-003 (Kabare JS): Fresh, Verified, Approved, 2026 -> REUSABLE
  // INST-004 (Baragwi High): Freshness expired (2026-02-10 -> >180 days old) -> UPDATE_REQUIRED
  // INST-005 (Karia JS): Freshness expired (2026-01-20) -> UPDATE_REQUIRED
  // INST-006 (Githure Sec): Stored under 2025 period -> PERIOD_CONFLICT
  // INST-007 (Ngariama Sec): Stored as Unverified (is_verified = 0) -> REVIEW_REQUIRED
  // INST-008 (Kiamutugu JS): Stored with incompatible definition/unit ('Kbps' instead of 'Mbps' for bandwidth, or 'Total including broken' instead of 'Functional only') -> DEFINITION_CONFLICT
  // INST-010 (Kianyaga Day Sec): Fresh, Verified, Approved, 2026 -> REUSABLE
  // INST-011 (Kianyaga TVET), INST-012 (Rukenya JS), INST-009 (Rungeto): NO_RECORD for ICT -> NO_RECORD

  const records: Array<[string, string, string, string, string, string, string, string, string, string, string, string | null, string | null, number, string, string, number]> = [
    // INST-001 (Kabare) - REUSABLE
    ['REC-001', 'DS-ICT-2026', 'INST-001', 'computer_lab_available', 'Yes', 'Boolean (Yes/No)', '2026', 'Dedicated functional computer laboratory present', 'Form Submission', 'Samuel Wachira', '2026-10-18T10:00:00Z', 'Miriam Akinyi', '2026-10-20T09:00:00Z', 1, 'Approved', '2026-11-15', 2],
    ['REC-002', 'DS-ICT-2026', 'INST-001', 'functional_computers', '42', 'Units', '2026', 'Working desktop and laptop computers for learner instruction', 'Form Submission', 'Samuel Wachira', '2026-10-18T10:00:00Z', 'Miriam Akinyi', '2026-10-20T09:00:00Z', 1, 'Approved', '2026-11-15', 2],
    ['REC-003', 'DS-ICT-2026', 'INST-001', 'internet_connected', 'Yes', 'Boolean (Yes/No)', '2026', 'Active broadband, fibre, or fixed LTE internet connection', 'Form Submission', 'Samuel Wachira', '2026-10-18T10:00:00Z', 'Miriam Akinyi', '2026-10-20T09:00:00Z', 1, 'Approved', '2026-11-15', 2],
    ['REC-004', 'DS-ICT-2026', 'INST-001', 'internet_bandwidth_mbps', '25', 'Mbps', '2026', 'Measured download bandwidth capacity available to school', 'Form Submission', 'Samuel Wachira', '2026-10-18T10:00:00Z', 'Miriam Akinyi', '2026-10-20T09:00:00Z', 1, 'Approved', '2026-11-15', 2],

    // INST-002 (Kabare) - REUSABLE
    ['REC-005', 'DS-ICT-2026', 'INST-002', 'computer_lab_available', 'Yes', 'Boolean (Yes/No)', '2026', 'Dedicated functional computer laboratory present', 'Form Submission', 'Grace Nyawira', '2026-10-22T11:00:00Z', 'Miriam Akinyi', '2026-10-24T10:00:00Z', 1, 'Approved', '2026-11-10', 1],
    ['REC-006', 'DS-ICT-2026', 'INST-002', 'functional_computers', '58', 'Units', '2026', 'Working desktop and laptop computers for learner instruction', 'Form Submission', 'Grace Nyawira', '2026-10-22T11:00:00Z', 'Miriam Akinyi', '2026-10-24T10:00:00Z', 1, 'Approved', '2026-11-10', 1],
    ['REC-007', 'DS-ICT-2026', 'INST-002', 'internet_connected', 'Yes', 'Boolean (Yes/No)', '2026', 'Active broadband, fibre, or fixed LTE internet connection', 'Form Submission', 'Grace Nyawira', '2026-10-22T11:00:00Z', 'Miriam Akinyi', '2026-10-24T10:00:00Z', 1, 'Approved', '2026-11-10', 1],
    ['REC-008', 'DS-ICT-2026', 'INST-002', 'internet_bandwidth_mbps', '50', 'Mbps', '2026', 'Measured download bandwidth capacity available to school', 'Form Submission', 'Grace Nyawira', '2026-10-22T11:00:00Z', 'Miriam Akinyi', '2026-10-24T10:00:00Z', 1, 'Approved', '2026-11-10', 1],

    // INST-003 (Kabare) - REUSABLE
    ['REC-009', 'DS-ICT-2026', 'INST-003', 'computer_lab_available', 'No', 'Boolean (Yes/No)', '2026', 'Dedicated functional computer laboratory present', 'Excel Import', 'Patrick Irungu', '2026-10-25T14:00:00Z', 'Miriam Akinyi', '2026-10-26T09:00:00Z', 1, 'Approved', '2026-10-26', 1],
    ['REC-010', 'DS-ICT-2026', 'INST-003', 'functional_computers', '14', 'Units', '2026', 'Working desktop and laptop computers for learner instruction', 'Excel Import', 'Patrick Irungu', '2026-10-25T14:00:00Z', 'Miriam Akinyi', '2026-10-26T09:00:00Z', 1, 'Approved', '2026-10-26', 1],
    ['REC-011', 'DS-ICT-2026', 'INST-003', 'internet_connected', 'Yes', 'Boolean (Yes/No)', '2026', 'Active broadband, fibre, or fixed LTE internet connection', 'Excel Import', 'Patrick Irungu', '2026-10-25T14:00:00Z', 'Miriam Akinyi', '2026-10-26T09:00:00Z', 1, 'Approved', '2026-10-26', 1],
    ['REC-012', 'DS-ICT-2026', 'INST-003', 'internet_bandwidth_mbps', '10', 'Mbps', '2026', 'Measured download bandwidth capacity available to school', 'Excel Import', 'Patrick Irungu', '2026-10-25T14:00:00Z', 'Miriam Akinyi', '2026-10-26T09:00:00Z', 1, 'Approved', '2026-10-26', 1],

    // INST-004 (Baragwi) - UPDATE_REQUIRED (stale > 180 days: 2026-02-10)
    ['REC-013', 'DS-ICT-2026', 'INST-004', 'computer_lab_available', 'Yes', 'Boolean (Yes/No)', '2026', 'Dedicated functional computer laboratory present', 'Form Submission', 'David Kariuki', '2026-02-10T09:00:00Z', 'Miriam Akinyi', '2026-02-12T10:00:00Z', 1, 'Approved', '2026-02-12', 1],
    ['REC-014', 'DS-ICT-2026', 'INST-004', 'functional_computers', '36', 'Units', '2026', 'Working desktop and laptop computers for learner instruction', 'Form Submission', 'David Kariuki', '2026-02-10T09:00:00Z', 'Miriam Akinyi', '2026-02-12T10:00:00Z', 1, 'Approved', '2026-02-12', 1],
    ['REC-015', 'DS-ICT-2026', 'INST-004', 'internet_connected', 'Yes', 'Boolean (Yes/No)', '2026', 'Active broadband, fibre, or fixed LTE internet connection', 'Form Submission', 'David Kariuki', '2026-02-10T09:00:00Z', 'Miriam Akinyi', '2026-02-12T10:00:00Z', 1, 'Approved', '2026-02-12', 1],
    ['REC-016', 'DS-ICT-2026', 'INST-004', 'internet_bandwidth_mbps', '20', 'Mbps', '2026', 'Measured download bandwidth capacity available to school', 'Form Submission', 'David Kariuki', '2026-02-10T09:00:00Z', 'Miriam Akinyi', '2026-02-12T10:00:00Z', 1, 'Approved', '2026-02-12', 1],

    // INST-005 (Baragwi) - UPDATE_REQUIRED (stale: 2026-01-25)
    ['REC-017', 'DS-ICT-2026', 'INST-005', 'computer_lab_available', 'No', 'Boolean (Yes/No)', '2026', 'Dedicated functional computer laboratory present', 'Excel Import', 'Margaret Wanjiku', '2026-01-25T11:00:00Z', 'Miriam Akinyi', '2026-01-26T15:00:00Z', 1, 'Approved', '2026-01-26', 1],
    ['REC-018', 'DS-ICT-2026', 'INST-005', 'functional_computers', '9', 'Units', '2026', 'Working desktop and laptop computers for learner instruction', 'Excel Import', 'Margaret Wanjiku', '2026-01-25T11:00:00Z', 'Miriam Akinyi', '2026-01-26T15:00:00Z', 1, 'Approved', '2026-01-26', 1],

    // INST-006 (Baragwi) - PERIOD_CONFLICT (stored for 2025)
    ['REC-019', 'DS-ICT-2026', 'INST-006', 'computer_lab_available', 'Yes', 'Boolean (Yes/No)', '2025', 'Dedicated functional computer laboratory present', 'Form Submission', 'Benson Murage', '2025-11-10T10:00:00Z', 'Miriam Akinyi', '2025-11-12T10:00:00Z', 1, 'Approved', '2025-11-12', 1],
    ['REC-020', 'DS-ICT-2026', 'INST-006', 'functional_computers', '22', 'Units', '2025', 'Working desktop and laptop computers for learner instruction', 'Form Submission', 'Benson Murage', '2025-11-10T10:00:00Z', 'Miriam Akinyi', '2025-11-12T10:00:00Z', 1, 'Approved', '2025-11-12', 1],

    // INST-007 (Ngariama) - REVIEW_REQUIRED (is_verified = 0)
    ['REC-021', 'DS-ICT-2026', 'INST-007', 'computer_lab_available', 'Yes', 'Boolean (Yes/No)', '2026', 'Dedicated functional computer laboratory present', 'Form Submission', 'Beatrice Muthoni', '2026-11-28T09:30:00Z', null, null, 0, 'Pending Approval', '2026-11-28', 1],
    ['REC-022', 'DS-ICT-2026', 'INST-007', 'functional_computers', '31', 'Units', '2026', 'Working desktop and laptop computers for learner instruction', 'Form Submission', 'Beatrice Muthoni', '2026-11-28T09:30:00Z', null, null, 0, 'Pending Approval', '2026-11-28', 1],
    ['REC-023', 'DS-ICT-2026', 'INST-007', 'internet_connected', 'Yes', 'Boolean (Yes/No)', '2026', 'Active broadband, fibre, or fixed LTE internet connection', 'Form Submission', 'Beatrice Muthoni', '2026-11-28T09:30:00Z', null, null, 0, 'Pending Approval', '2026-11-28', 1],

    // INST-008 (Ngariama) - DEFINITION_CONFLICT (different definition & unit)
    ['REC-024', 'DS-ICT-2026', 'INST-008', 'functional_computers', '18', 'All Devices (incl. non-functional)', '2026', 'Includes broken and administrative PCs, not strictly learner-instructional', 'Excel Import', 'John Kinyua', '2026-10-15T08:00:00Z', 'Miriam Akinyi', '2026-10-16T09:00:00Z', 1, 'Approved', '2026-10-16', 1],
    ['REC-025', 'DS-ICT-2026', 'INST-008', 'internet_bandwidth_mbps', '8192', 'Kbps', '2026', 'Peak burst rate in kilobits per second rather than sustained Mbps', 'Excel Import', 'John Kinyua', '2026-10-15T08:00:00Z', 'Miriam Akinyi', '2026-10-16T09:00:00Z', 1, 'Approved', '2026-10-16', 1],

    // INST-010 (Kianyaga) - REUSABLE
    ['REC-026', 'DS-ICT-2026', 'INST-010', 'computer_lab_available', 'Yes', 'Boolean (Yes/No)', '2026', 'Dedicated functional computer laboratory present', 'Form Submission', 'Francis Mwangi', '2026-11-05T13:00:00Z', 'Miriam Akinyi', '2026-11-06T10:00:00Z', 1, 'Approved', '2026-11-06', 1],
    ['REC-027', 'DS-ICT-2026', 'INST-010', 'functional_computers', '48', 'Units', '2026', 'Working desktop and laptop computers for learner instruction', 'Form Submission', 'Francis Mwangi', '2026-11-05T13:00:00Z', 'Miriam Akinyi', '2026-11-06T10:00:00Z', 1, 'Approved', '2026-11-06', 1],
    ['REC-028', 'DS-ICT-2026', 'INST-010', 'internet_connected', 'Yes', 'Boolean (Yes/No)', '2026', 'Active broadband, fibre, or fixed LTE internet connection', 'Form Submission', 'Francis Mwangi', '2026-11-05T13:00:00Z', 'Miriam Akinyi', '2026-11-06T10:00:00Z', 1, 'Approved', '2026-11-06', 1],
    ['REC-029', 'DS-ICT-2026', 'INST-010', 'internet_bandwidth_mbps', '30', 'Mbps', '2026', 'Measured download bandwidth capacity available to school', 'Form Submission', 'Francis Mwangi', '2026-11-05T13:00:00Z', 'Miriam Akinyi', '2026-11-06T10:00:00Z', 1, 'Approved', '2026-11-06', 1],

    // Enrolment & Infrastructure sample records for analytics & repository depth
    ['REC-030', 'DS-ENR-2026', 'INST-001', 'total_enrolment', '684', 'Learners', '2026', 'Total active enrolled learners across all grades/forms', 'Form Submission', 'Samuel Wachira', '2026-10-05T09:00:00Z', 'Evelyn Muthoni', '2026-10-07T14:00:00Z', 1, 'Approved', '2026-10-07', 1],
    ['REC-031', 'DS-ENR-2026', 'INST-002', 'total_enrolment', '742', 'Learners', '2026', 'Total active enrolled learners across all grades/forms', 'Form Submission', 'Grace Nyawira', '2026-10-05T09:00:00Z', 'Evelyn Muthoni', '2026-10-07T14:00:00Z', 1, 'Approved', '2026-10-07', 1],
    ['REC-032', 'DS-ENR-2026', 'INST-004', 'total_enrolment', '610', 'Learners', '2026', 'Total active enrolled learners across all grades/forms', 'Form Submission', 'David Kariuki', '2026-10-06T10:00:00Z', 'Evelyn Muthoni', '2026-10-08T11:00:00Z', 1, 'Approved', '2026-10-08', 1],
    ['REC-033', 'DS-ENR-2026', 'INST-007', 'total_enrolment', '525', 'Learners', '2026', 'Total active enrolled learners across all grades/forms', 'Form Submission', 'Beatrice Muthoni', '2026-10-06T11:00:00Z', 'Evelyn Muthoni', '2026-10-08T11:00:00Z', 1, 'Approved', '2026-10-08', 1],
    ['REC-034', 'DS-ENR-2026', 'INST-010', 'total_enrolment', '790', 'Learners', '2026', 'Total active enrolled learners across all grades/forms', 'Form Submission', 'Francis Mwangi', '2026-10-05T15:00:00Z', 'Evelyn Muthoni', '2026-10-07T16:00:00Z', 1, 'Approved', '2026-10-07', 1],
    ['REC-035', 'DS-INF-2025', 'INST-001', 'permanent_classrooms', '18', 'Rooms', '2025', 'Number of structurally sound permanent classrooms', 'Form Submission', 'Samuel Wachira', '2025-11-12T10:00:00Z', 'Daniel Njoroge', '2025-11-15T10:00:00Z', 1, 'Approved', '2025-11-15', 3],
    ['REC-036', 'DS-STF-2026', 'INST-001', 'ict_teachers_count', '4', 'Staff', '2026', 'Number of qualified teachers handling Computer Studies or STEM ICT', 'Form Submission', 'Samuel Wachira', '2026-09-20T10:00:00Z', 'Evelyn Muthoni', '2026-09-22T12:00:00Z', 1, 'Approved', '2026-09-22', 1],
  ];

  const insertRec = db.prepare(
    `INSERT INTO data_records (id, dataset_id, institution_id, indicator_key, value_text, unit, reporting_period, definition, source_type, submitted_by, submitted_at, verified_by, verified_at, is_verified, approval_status, freshness_date, version)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const r of records) insertRec.run(...r);

  // 8. Form Definitions, Versions & Fields
  const forms = [
    ['FRM-ICT-10', 'NERIS-FRM-2026-01', 'Grade 10 ICT Infrastructure Readiness', 'Directorate of ICT & Digital Learning', 'Assesses computer laboratories, functional learner devices, internet bandwidth, and power backup.', 'REQ-2026-001', 'Evelyn Muthoni', 2, 'OPEN FOR SUBMISSION', '2026', '2026-12-22', JSON.stringify(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']), '2026-11-01T09:00:00Z', '2026-12-01T10:00:00Z'],
    ['FRM-TXT-26', 'NERIS-FRM-2026-02', 'Term 3 Core Textbook & Learning Material Audit', 'Curriculum Support Services', 'Captures learner-to-textbook ratios and shortage gaps across core Grade 7–10 subjects.', 'REQ-2026-002', 'Patrick Irungu', 1, 'OPEN FOR SUBMISSION', '2026', '2026-12-18', JSON.stringify(['Kabare', 'Baragwi']), '2026-11-10T09:00:00Z', '2026-11-20T10:00:00Z'],
    ['FRM-INF-26', 'NERIS-FRM-2026-03', 'Laboratory & Workshop Safety Compliance Return', 'Quality Assurance & Standards', 'Annual physical safety, fire suppression, and ventilation readiness verification.', 'REQ-2026-003', 'Daniel Njoroge', 1, 'APPROVAL', '2026', '2027-01-15', JSON.stringify(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']), '2026-11-28T11:00:00Z', '2026-12-05T14:00:00Z'],
  ];
  const insertFormDef = db.prepare(
    `INSERT INTO form_definitions (id, code, title, department, description, data_request_id, created_by, current_version, lifecycle_status, reporting_period, deadline, target_zones_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const f of forms) insertFormDef.run(...f);

  const formVersions = [
    ['FV-ICT-1', 'FRM-ICT-10', 1, 'Initial baseline ICT survey release', 'Evelyn Muthoni', '2026-09-01T09:00:00Z', 1],
    ['FV-ICT-2', 'FRM-ICT-10', 2, 'Clarified functional computers definition (learner instruction only) and added bandwidth Mbps', 'Miriam Akinyi', '2026-11-01T09:00:00Z', 1],
    ['FV-TXT-1', 'FRM-TXT-26', 1, 'Term 3 core textbook inventory release', 'Patrick Irungu', '2026-11-10T09:00:00Z', 1],
    ['FV-INF-1', 'FRM-INF-26', 1, 'Draft awaiting County Officer approval', 'Daniel Njoroge', '2026-11-28T11:00:00Z', 0],
  ];
  const insertFV = db.prepare(
    `INSERT INTO form_versions (id, form_id, version_number, change_summary, created_by, created_at, is_published) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const fv of formVersions) insertFV.run(...fv);

  const formFields = [
    // FV-ICT-2 fields
    ['FF-1', 'FV-ICT-2', 'computer_lab_available', 'Does the institution have a dedicated functional computer laboratory?', 'yes_no', 'Answer Yes only if a dedicated room with power and desks exists.', 1, null, JSON.stringify(['Yes', 'No']), null, null, null, 'computer_lab_available', 1],
    ['FF-2', 'FV-ICT-2', 'functional_computers', 'Number of functional computers for learner instruction', 'integer', 'Exclude broken or purely administrative office devices.', 1, JSON.stringify({ min: 0, max: 500 }), null, null, null, null, 'functional_computers', 2],
    ['FF-3', 'FV-ICT-2', 'internet_connected', 'Is the institution connected to active internet?', 'yes_no', 'Fixed fibre, wireless broadband, or stable LTE router.', 1, null, JSON.stringify(['Yes', 'No']), null, null, null, 'internet_connected', 3],
    ['FF-4', 'FV-ICT-2', 'internet_provider', 'Primary Internet Service Provider (ISP)', 'dropdown', 'Only required if active internet is Yes.', 0, null, JSON.stringify(['Safaricom Fibre', 'Telkom Kenya', 'Liquid Intelligent', 'Starlink', 'Other']), JSON.stringify({ dependsOnKey: 'internet_connected', equalsValue: 'Yes' }), null, null, null, 4],
    ['FF-5', 'FV-ICT-2', 'internet_bandwidth_mbps', 'Measured download bandwidth (Mbps)', 'decimal', 'Enter speed in Mbps (e.g. 25.0).', 0, JSON.stringify({ min: 0, max: 2000 }), null, JSON.stringify({ dependsOnKey: 'internet_connected', equalsValue: 'Yes' }), null, null, 'internet_bandwidth_mbps', 5],
    ['FF-6', 'FV-ICT-2', 'power_backup_type', 'Available power backup options', 'checkboxes', 'Select all functional backup power sources.', 0, null, JSON.stringify(['Solar Hybrid', 'Diesel Generator', 'UPS Units Only', 'None']), null, null, null, null, 6],
    ['FF-7', 'FV-ICT-2', 'assessment_date', 'Date of physical ICT inspection', 'date', null, 1, null, null, null, null, null, null, 7],
    ['FF-8', 'FV-ICT-2', 'estimated_devices_per_100', 'Calculated computers per 100 learners (if enrolment ~500)', 'calculated', 'Auto-calculated indicator from functional computers.', 0, null, null, null, 'functional_computers / 5', null, null, 8],
    ['FF-9', 'FV-ICT-2', 'device_inventory_breakdown', 'Lab Hardware Breakdown by Room', 'repeating_table', 'List each computer lab or ICT room.', 0, null, null, null, null, JSON.stringify(['Room Name', 'Working Units', 'Non-Working Units']), null, 9],
    ['FF-10', 'FV-ICT-2', 'evidence_attachment', 'Upload signed ICT verification sheet (PDF/JPG/PNG)', 'file', 'Optional supporting inspection document.', 0, null, null, null, null, null, null, 10],

    // FV-TXT-1 fields
    ['FF-11', 'FV-TXT-1', 'textbook_learner_ratio', 'Overall Core Textbook-to-Learner Ratio', 'decimal', 'Example: 1.0 means 1 book per learner.', 1, JSON.stringify({ min: 0, max: 5 }), null, null, null, null, 'textbook_learner_ratio', 1],
    ['FF-12', 'FV-TXT-1', 'priority_shortage_subject', 'Subject with highest textbook deficit', 'dropdown', null, 1, null, JSON.stringify(['Mathematics', 'Integrated Science', 'English', 'Kiswahili', 'Computer Studies', 'No Deficit']), null, null, null, null, 2],
    ['FF-13', 'FV-TXT-1', 'remarks', 'Head Teacher Remarks on Learning Resources', 'long_text', null, 0, null, null, null, null, null, null, 3],

    // FV-INF-1 fields
    ['FF-14', 'FV-INF-1', 'permanent_classrooms', 'Total permanent classrooms', 'integer', null, 1, JSON.stringify({ min: 1, max: 100 }), null, null, null, null, 'permanent_classrooms', 1],
    ['FF-15', 'FV-INF-1', 'fire_extinguishers_serviced', 'Are laboratory fire extinguishers serviced within last 12 months?', 'yes_no', null, 1, null, JSON.stringify(['Yes', 'No']), null, null, null, null, 2],
  ];
  const insertFF = db.prepare(
    `INSERT INTO form_fields (id, form_version_id, field_key, label, field_type, help_text, required, validation_json, options_json, conditional_json, formula, table_columns_json, indicator_key, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const ff of formFields) insertFF.run(...ff);

  // 9. Data Requests (3 sample requests + pre-computed reuse assessment on REQ-2026-001)
  const req1Indicators = [
    { indicatorKey: 'computer_lab_available', label: 'Computer Laboratory Available', definition: 'Dedicated functional computer laboratory present', unit: 'Boolean (Yes/No)', dataType: 'boolean' },
    { indicatorKey: 'functional_computers', label: 'Functional Computers Count', definition: 'Working desktop and laptop computers for learner instruction', unit: 'Units', dataType: 'integer' },
    { indicatorKey: 'internet_connected', label: 'Active Internet Connectivity', definition: 'Active broadband, fibre, or fixed LTE internet connection', unit: 'Boolean (Yes/No)', dataType: 'boolean' },
    { indicatorKey: 'internet_bandwidth_mbps', label: 'Internet Bandwidth Speed', definition: 'Measured download bandwidth capacity available to school', unit: 'Mbps', dataType: 'decimal' },
  ];
  const req2Indicators = [
    { indicatorKey: 'textbook_learner_ratio', label: 'Core Textbook Ratio', definition: 'Average number of core textbooks per learner.', unit: 'Ratio', dataType: 'decimal' },
  ];
  const req3Indicators = [
    { indicatorKey: 'permanent_classrooms', label: 'Permanent Classrooms', definition: 'Number of structurally sound permanent classrooms.', unit: 'Rooms', dataType: 'integer' },
  ];

  const insertReq = db.prepare(
    `INSERT INTO data_requests (id, reference_code, title, department, owner_user_id, owner_name, purpose, reporting_period, target_scope_json, required_indicators_json, deadline, output_format, classification, access_permissions, status, reuse_summary_json, linked_form_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  insertReq.run(
    'REQ-2026-001',
    'NERIS-REQ-2026-001',
    '2026 Secondary & Junior School ICT Connectivity & Lab Readiness',
    'Directorate of ICT & Digital Learning',
    'USR-NAT',
    'Dr. Catherine Wanjiru',
    'Determine Grade 10 digital readiness and targeted broadband expansion grants across Kirinyaga East institutions without re-collecting verified 2026 records.',
    '2026',
    JSON.stringify({ county: 'Kirinyaga County', subCounty: 'Kirinyaga East', zones: ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'], categories: ['Public Secondary', 'Junior School'] }),
    JSON.stringify(req1Indicators),
    '2026-12-22',
    'XLSX + PDF Briefing',
    'Internal',
    'National, County, Sub-County & Assigned Zonal Officers',
    'In Progress',
    null,
    'FRM-ICT-10',
    '2026-11-01T08:30:00Z',
    '2026-12-05T14:00:00Z'
  );

  insertReq.run(
    'REQ-2026-002',
    'NERIS-REQ-2026-002',
    'Term 3 Core Textbook & Learning Material Gap Analysis',
    'Curriculum Support Services',
    'USR-SUB',
    'Evelyn Muthoni',
    'Identify textbook allocation shortfalls prior to 2027 Term 1 procurement.',
    '2026',
    JSON.stringify({ county: 'Kirinyaga County', subCounty: 'Kirinyaga East', zones: ['Kabare', 'Baragwi'], categories: ['Public Secondary', 'Junior School'] }),
    JSON.stringify(req2Indicators),
    '2026-12-18',
    'DOCX + XLSX',
    'Internal',
    'Sub-County & Zonal Officers',
    'Published',
    null,
    'FRM-TXT-26',
    '2026-11-10T08:00:00Z',
    '2026-11-20T10:00:00Z'
  );

  insertReq.run(
    'REQ-2026-003',
    'NERIS-REQ-2026-003',
    '2026 Science & ICT Lab Physical Safety Audit',
    'Quality Assurance & Standards',
    'USR-CTY',
    'Daniel Njoroge',
    'Verify classroom capacity and laboratory fire safety compliance across Kirinyaga East.',
    '2026',
    JSON.stringify({ county: 'Kirinyaga County', subCounty: 'Kirinyaga East', zones: ['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga'], categories: ['Public Secondary'] }),
    JSON.stringify(req3Indicators),
    '2027-01-15',
    'PDF',
    'Restricted',
    'County & Sub-County QA Officers',
    'Pending Approval',
    null,
    'FRM-INF-26',
    '2026-11-28T11:00:00Z',
    '2026-12-05T14:00:00Z'
  );

  // 10. Form Assignments & Submissions (for School Portal, Approvals, Analytics)
  const assignments = [
    ['ASN-001', 'FRM-ICT-10', 'FV-ICT-2', 'INST-001', 'Approved', '2026-11-02T08:00:00Z', '2026-12-22', 1, JSON.stringify([])],
    ['ASN-002', 'FRM-ICT-10', 'FV-ICT-2', 'INST-004', 'Pending', '2026-11-02T08:00:00Z', '2026-12-22', 1, JSON.stringify(['functional_computers', 'internet_bandwidth_mbps'])],
    ['ASN-003', 'FRM-ICT-10', 'FV-ICT-2', 'INST-007', 'Submitted', '2026-11-02T08:00:00Z', '2026-12-22', 0, JSON.stringify([])],
    ['ASN-004', 'FRM-ICT-10', 'FV-ICT-2', 'INST-008', 'Returned', '2026-11-02T08:00:00Z', '2026-12-22', 0, JSON.stringify([])],
    ['ASN-005', 'FRM-ICT-10', 'FV-ICT-2', 'INST-012', 'Overdue', '2026-11-02T08:00:00Z', '2026-12-01', 0, JSON.stringify([])],
    ['ASN-006', 'FRM-TXT-26', 'FV-TXT-1', 'INST-001', 'Pending', '2026-11-12T08:00:00Z', '2026-12-18', 0, JSON.stringify([])],
    ['ASN-007', 'FRM-TXT-26', 'FV-TXT-1', 'INST-002', 'Draft Saved', '2026-11-12T08:00:00Z', '2026-12-18', 0, JSON.stringify([])],
    ['ASN-008', 'FRM-TXT-26', 'FV-TXT-1', 'INST-004', 'Submitted', '2026-11-12T08:00:00Z', '2026-12-18', 0, JSON.stringify([])],
  ];
  const insertAsn = db.prepare(
    `INSERT INTO form_assignments (id, form_id, form_version_id, institution_id, status, assigned_at, due_date, is_partial_reuse, missing_fields_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const a of assignments) insertAsn.run(...a);

  const submissions = [
    ['SUB-001', 'ASN-001', 'FRM-ICT-10', 'FV-ICT-2', 'INST-001', 'Samuel Wachira', 'Approved', 'Verified against lab inspection register. Eligible for central repository reuse.', '2026-11-15T09:20:00Z', 'Miriam Akinyi', '2026-11-16T11:10:00Z', JSON.stringify([{ name: 'kabare_lab_inspection.pdf', sizeKb: 240 }])],
    ['SUB-002', 'ASN-003', 'FRM-ICT-10', 'FV-ICT-2', 'INST-007', 'Beatrice Muthoni', 'Submitted', null, '2026-11-28T09:30:00Z', null, null, JSON.stringify([])],
    ['SUB-003', 'ASN-004', 'FRM-ICT-10', 'FV-ICT-2', 'INST-008', 'John Kinyua', 'Returned', 'Bandwidth was reported in Kbps (8192) and computer count included non-functional units. Please resubmit using Mbps and functional learner computers only.', '2026-11-19T14:00:00Z', 'Miriam Akinyi', '2026-11-21T10:15:00Z', JSON.stringify([])],
    ['SUB-004', 'ASN-007', 'FRM-TXT-26', 'FV-TXT-1', 'INST-002', 'Grace Nyawira', 'Draft', null, '2026-12-03T11:45:00Z', null, null, JSON.stringify([])],
    ['SUB-005', 'ASN-008', 'FRM-TXT-26', 'FV-TXT-1', 'INST-004', 'David Kariuki', 'Submitted', null, '2026-12-04T15:30:00Z', null, null, JSON.stringify([])],
  ];
  const insertSub = db.prepare(
    `INSERT INTO form_submissions (id, assignment_id, form_id, form_version_id, institution_id, submitted_by, status, reviewer_comments, submitted_at, reviewed_by, reviewed_at, attachments_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const s of submissions) insertSub.run(...s);

  const answers = [
    ['ANS-001', 'SUB-001', 'computer_lab_available', JSON.stringify('Yes')],
    ['ANS-002', 'SUB-001', 'functional_computers', JSON.stringify(42)],
    ['ANS-003', 'SUB-001', 'internet_connected', JSON.stringify('Yes')],
    ['ANS-004', 'SUB-001', 'internet_provider', JSON.stringify('Safaricom Fibre')],
    ['ANS-005', 'SUB-001', 'internet_bandwidth_mbps', JSON.stringify(25)],
    ['ANS-006', 'SUB-001', 'assessment_date', JSON.stringify('2026-11-14')],
    ['ANS-007', 'SUB-002', 'computer_lab_available', JSON.stringify('Yes')],
    ['ANS-008', 'SUB-002', 'functional_computers', JSON.stringify(31)],
    ['ANS-009', 'SUB-002', 'internet_connected', JSON.stringify('Yes')],
    ['ANS-010', 'SUB-003', 'computer_lab_available', JSON.stringify('No')],
    ['ANS-011', 'SUB-003', 'functional_computers', JSON.stringify(18)],
    ['ANS-012', 'SUB-004', 'textbook_learner_ratio', JSON.stringify(0.92)],
    ['ANS-013', 'SUB-005', 'textbook_learner_ratio', JSON.stringify(0.85)],
    ['ANS-014', 'SUB-005', 'priority_shortage_subject', JSON.stringify('Integrated Science')],
  ];
  const insertAns = db.prepare(
    `INSERT INTO submission_answers (id, submission_id, field_key, value_json) VALUES (?, ?, ?, ?)`
  );
  for (const a of answers) insertAns.run(...a);

  // 11. Approvals & Workflows
  const approvals = [
    ['APR-001', 'DataRequest', 'REQ-2026-003', '2026 Science & ICT Lab Physical Safety Audit', 'County / Sub-County Governance Review', 'SUB_COUNTY_OFFICER', 'Daniel Njoroge', '2026-12-05T14:00:00Z', null, null, 'Pending', 'Awaiting reuse assessment clearance and approval prior to publishing.', JSON.stringify([{ stage: 'Submitted', actor: 'Daniel Njoroge', decision: 'Submitted', comment: 'Prepared safety compliance return for secondary schools.', timestamp: '2026-12-05T14:00:00Z' }])],
    ['APR-002', 'FormVersion', 'FV-INF-1', 'Laboratory & Workshop Safety Compliance Return (v1)', 'Form Publishing Approval', 'DATA_STEWARD', 'Daniel Njoroge', '2026-12-05T14:05:00Z', null, null, 'Pending', 'Validate indicator mapping against NERIS-DS-003 before opening submissions.', JSON.stringify([{ stage: 'Form Validated', actor: 'Daniel Njoroge', decision: 'Submitted', comment: 'All mandatory validation rules attached.', timestamp: '2026-12-05T14:05:00Z' }])],
    ['APR-003', 'FormSubmission', 'SUB-002', 'Ngariama Secondary School — ICT Readiness Submission', 'Data Verification', 'DATA_STEWARD', 'Beatrice Muthoni', '2026-11-28T09:30:00Z', null, null, 'Pending', 'Submitted by school; requires Data Steward verification before entering reusable repository.', JSON.stringify([{ stage: 'School Submitted', actor: 'Beatrice Muthoni', decision: 'Submitted', comment: 'Completed online return.', timestamp: '2026-11-28T09:30:00Z' }])],
    ['APR-004', 'Dataset', 'DS-TXT-2026', '2026 Textbook & Learning Resource Distribution', 'Repository Certification', 'DATA_STEWARD', 'Patrick Irungu', '2026-12-01T10:05:00Z', null, null, 'Pending', 'Zonal textbook dataset pending final steward approval.', JSON.stringify([{ stage: 'Zonal Consolidation', actor: 'Patrick Irungu', decision: 'Submitted', comment: 'Compiled from Kabare & Baragwi returns.', timestamp: '2026-12-01T10:05:00Z' }])],
    ['APR-005', 'FormSubmission', 'SUB-001', 'Kabare Mixed Secondary School — ICT Readiness Submission', 'Data Verification', 'DATA_STEWARD', 'Samuel Wachira', '2026-11-15T09:20:00Z', 'Miriam Akinyi', '2026-11-16T11:10:00Z', 'Approved', 'Verified and promoted to central repository (NERIS-DS-001).', JSON.stringify([{ stage: 'School Submitted', actor: 'Samuel Wachira', decision: 'Submitted', comment: 'Attached inspection sheet.', timestamp: '2026-11-15T09:20:00Z' }, { stage: 'Data Verification', actor: 'Miriam Akinyi', decision: 'Approved', comment: 'Verified against lab inspection register.', timestamp: '2026-11-16T11:10:00Z' }])],
  ];
  const insertApr = db.prepare(
    `INSERT INTO approvals (id, entity_type, entity_id, entity_title, current_stage, assigned_role, requested_by, requested_at, reviewer_name, reviewed_at, decision, comments, history_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const ap of approvals) insertApr.run(...ap);

  // 12. Notifications
  const notifications = [
    ['NTF-001', 'ROLE:SCHOOL_USER', 'Form Assignment: Term 3 Core Textbook Audit', 'Assigned schools have an open return due 18 Dec 2026.', 'Form Assignment', 'school_portal', 'ASN-006', 0, '2026-12-08T08:30:00Z'],
    ['NTF-002', 'ROLE:SCHOOL_USER', 'ICT Readiness Verification Policy', 'Verified 2026 ICT Infrastructure returns are promoted for reuse without re-collection.', 'Approved Dataset', 'school_portal', 'ASN-001', 1, '2026-11-16T11:15:00Z'],
    ['NTF-003', 'ROLE:DATA_STEWARD', 'Submission Pending Verification', 'Ngariama Secondary School submitted ICT Infrastructure Readiness (SUB-002) for review.', 'Approval', 'approvals', 'APR-003', 0, '2026-11-28T09:35:00Z'],
    ['NTF-004', 'ROLE:SUB_COUNTY_OFFICER', 'Overdue Submission Alert', 'Rukenya Junior School (Kianyaga Zone) is overdue on Grade 10 ICT Infrastructure Readiness.', 'Deadline', 'analytics', 'ASN-005', 0, '2026-12-02T07:00:00Z'],
    ['NTF-005', 'USR-ADMIN', 'New Data Request Pending Approval', 'REQ-2026-003 (Lab Physical Safety Audit) requires workflow review.', 'Data Request', 'approvals', 'APR-001', 0, '2026-12-05T14:05:00Z'],
    ['NTF-006', 'ROLE:ZONAL_OFFICER', 'Data Reuse Engine Reduced Duplicate Forms', 'Verified 2026 ICT baseline records are available for reuse within scoped zones.', 'Dataset', 'reuse_engine', 'REQ-2026-001', 0, '2026-12-06T10:00:00Z'],
  ];
  const insertNtf = db.prepare(
    `INSERT INTO notifications (id, user_id, title, message, category, related_module, related_id, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const n of notifications) insertNtf.run(...n);

  // 13. Generated Reports Archive
  const reports = [
    ['RPT-001', 'Kirinyaga East ICT Readiness & Data Reuse Executive Brief', 'pdf', '2026', '2026-12-08', 'NERIS-DS-001, NERIS-DS-002 (Synthetic Pilot)', JSON.stringify({ county: 'Kirinyaga County', subCounty: 'Kirinyaga East' }), 'NERIS-TPL-v2.0', 'Approved', 'Dr. Catherine Wanjiru', 'REQ-2026-001', '2026-12-08T14:00:00Z'],
    ['RPT-002', 'Kirinyaga East Enrolment & Staffing Consolidated Workbook', 'xlsx', '2026', '2026-12-05', 'NERIS-DS-002, NERIS-DS-004 (Synthetic Pilot)', JSON.stringify({ county: 'Kirinyaga County', subCounty: 'Kirinyaga East' }), 'NERIS-TPL-v2.0', 'Approved', 'Evelyn Muthoni', null, '2026-12-05T16:20:00Z'],
    ['RPT-003', 'Stakeholder Pilot Briefing Deck — Reuse Before Requesting', 'pptx', '2026', '2026-12-09', 'NERIS-DS-001 through NERIS-DS-006 (Synthetic)', JSON.stringify({ county: 'Kirinyaga County' }), 'NERIS-TPL-v2.0', 'Pending Approval', 'Joseph Mungai (Admin)', 'REQ-2026-001', '2026-12-09T09:45:00Z'],
  ];
  const insertRpt = db.prepare(
    `INSERT INTO generated_reports (id, title, format, reporting_period, data_as_at, sources_text, filters_json, template_version, approval_status, prepared_by, data_request_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const r of reports) insertRpt.run(...r);

  // 14. Initial Immutable Audit Events (Cryptographically Hash-Chained)
  const audits = [
    ['AUD-0001', 'USR-ADMIN', 'Joseph Mungai (Admin)', 'SYSTEM_ADMIN', 'SYSTEM_INITIALIZED', 'NERIS v2.0 Pilot', 'Initialized Kirinyaga East synthetic pilot dataset across 4 zones and 12 institutions.', null, JSON.stringify({ zones: 4, institutions: 12 }), '2026-11-01T08:00:00Z'],
    ['AUD-0002', 'USR-NAT', 'Dr. Catherine Wanjiru', 'NATIONAL_OFFICER', 'DATA_REQUEST_CREATED', 'NERIS-REQ-2026-001', 'Created ICT Connectivity & Lab Readiness request and triggered Data Reuse Engine.', null, JSON.stringify({ reportingPeriod: '2026', indicators: 4 }), '2026-11-01T08:30:00Z'],
    ['AUD-0003', 'USR-STW', 'Miriam Akinyi', 'DATA_STEWARD', 'SUBMISSION_VERIFIED', 'SUB-001 (INST-001)', 'Verified Kabare Mixed Secondary School ICT submission and promoted values to NERIS-DS-001.', JSON.stringify({ is_verified: false }), JSON.stringify({ is_verified: true }), '2026-11-16T11:10:00Z'],
    ['AUD-0004', 'USR-STW', 'Miriam Akinyi', 'DATA_STEWARD', 'SUBMISSION_RETURNED', 'SUB-003 (INST-008)', 'Returned Kiamutugu Junior School submission due to Kbps vs Mbps unit definition conflict.', JSON.stringify({ status: 'Submitted' }), JSON.stringify({ status: 'Returned' }), '2026-11-21T10:15:00Z'],
    ['AUD-0005', 'USR-ZONE', 'Patrick Irungu', 'ZONAL_OFFICER', 'EXCEL_BULK_IMPORT', 'NERIS-DS-001', 'Imported 3 Kabare Zone institution ICT baseline records via validated Excel template.', null, JSON.stringify({ validRecords: 3, invalidRecords: 0 }), '2026-10-25T14:00:00Z'],
  ] as const;
  const insertAud = db.prepare(
    `INSERT INTO audit_events (id, user_id, user_name, user_role, action, related_record, description, previous_value_json, new_value_json, created_at, prev_hash, event_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let seedPrevHash = 'GENESIS';
  for (const a of audits) {
    const evHash = computeAuditHash({
      id: a[0],
      userId: a[1],
      action: a[4],
      relatedRecord: a[5],
      description: a[6],
      createdAt: a[9],
      prevHash: seedPrevHash,
    });
    insertAud.run(...a, seedPrevHash, evHash);
    seedPrevHash = evHash;
  }

  // 15. System Settings
  const settings = [
    ['freshness_policy_days', JSON.stringify(180), now, 'USR-ADMIN'],
    ['active_reporting_periods', JSON.stringify(['2025', '2026', '2027']), now, 'USR-ADMIN'],
    ['institution_categories', JSON.stringify(['Public Primary', 'Junior School', 'Public Secondary', 'Private Secondary', 'Vocational Training']), now, 'USR-ADMIN'],
    ['notification_rules', JSON.stringify({ deadlineReminderDays: 5, autoNotifyOnReturn: true, autoNotifyOnReuse: true }), now, 'USR-ADMIN'],
    ['pilot_governance', JSON.stringify({ pilotSubCounty: 'Kirinyaga East', status: 'Prototype pending institutional review and approval', externalSyncEnabled: false }), now, 'USR-ADMIN'],
    ['retention_policy_days', JSON.stringify({ auditLogs: 2555, operationalReturns: 1825, expiredSessions: 1, backups: 90 }), now, 'USR-ADMIN'],
  ];
  const insertSet = db.prepare(
    `INSERT INTO system_settings (key, value_json, updated_at, updated_by) VALUES (?, ?, ?, ?)`
  );
  for (const s of settings) insertSet.run(...s);

  // 16. Baseline Incident Response Drill & Privacy Governance Records
  db.prepare(
    `INSERT INTO security_incidents (id, category, severity, affected_component, title, description, status, containment_actions, remediation, lessons_learned, reported_by, detected_at, resolved_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'INC-001',
    'Credential compromise',
    'High',
    'Authentication & Bootstrap Flow',
    'Legacy Hardcoded Demonstration Credential Removal Drill',
    'Pre-release security audit identified static demo passwords in bootstrap seed and client login screen.',
    'Resolved',
    'Invalidated legacy credential hash on server startup and cleared prior administrative sessions.',
    'Replaced static credentials with one-time first-run claim / environment secret management and random one-time staff passwords.',
    'Enforce credential scanning in CI/CD and require MFA enrollment for privileged accounts.',
    'Joseph Mungai (Admin)',
    '2026-12-09T10:00:00Z',
    '2026-12-10T06:50:00Z'
  );

  db.prepare(
    `INSERT INTO privacy_requests (id, request_type, subject_ref, institutional_scope, reason, status, handled_by, created_by, created_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'PRV-001',
    'Access / Correction',
    'INST-008-CONTACT',
    'Ngariama Zone · Kiamutugu Junior School',
    'Kenya Data Protection Act 2019 s.26 verification of institutional contact metadata accuracy (synthetic pilot drill).',
    'Completed',
    'Joseph Mungai (Admin)',
    'USR-ADMIN',
    '2026-12-01T09:00:00Z',
    '2026-12-02T11:30:00Z'
  );
}

export function ensureAdminBootstrapState(): void {
  const adminRow = db
    .prepare(`SELECT id, password_hash, admin_claimed FROM users WHERE id = 'USR-ADMIN'`)
    .get() as { id: string; password_hash: string; admin_claimed?: number } | undefined;
  if (!adminRow) return;

  const envAdminPass = process.env.NERIS_ADMIN_PASSWORD?.trim();
  if (envAdminPass) {
    db.prepare(`UPDATE users SET password_hash = ?, admin_claimed = 1 WHERE id = 'USR-ADMIN'`).run(
      hashPassword(envAdminPass)
    );
    return;
  }

  // Invalidate any legacy placeholder/weak boot password so first-run admin setup is enforced
  const legacyPlaceholder = ['NerisDemo', '@', '2026'].join('');
  if (adminRow.admin_claimed !== 1 || verifyPassword(legacyPlaceholder, adminRow.password_hash)) {
    db.prepare(`UPDATE users SET password_hash = '!UNCLAIMED_SETUP_REQUIRED', admin_claimed = 0 WHERE id = 'USR-ADMIN'`).run();
    db.prepare(`DELETE FROM sessions WHERE user_id = 'USR-ADMIN'`).run();
  }
}
