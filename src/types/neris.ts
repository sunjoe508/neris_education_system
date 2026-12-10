export type RoleCode =
  | 'SYSTEM_ADMIN'
  | 'NATIONAL_OFFICER'
  | 'COUNTY_OFFICER'
  | 'SUB_COUNTY_OFFICER'
  | 'ZONAL_OFFICER'
  | 'SCHOOL_USER'
  | 'DATA_STEWARD'
  | 'AUDITOR';

export type ScopeLevel = 'national' | 'county' | 'sub_county' | 'zone' | 'institution';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  username: string;
  roleCode: RoleCode;
  roleName: string;
  designation: string;
  department: string;
  scopeLevel: ScopeLevel;
  scopeCounty: string | null;
  scopeSubCounty: string | null;
  scopeZone: string | null;
  scopeInstitutionId: string | null;
  scopeInstitutionName?: string | null;
  status: 'active' | 'pending_verification' | 'suspended';
  emailVerified: boolean;
  mfaEnabled?: boolean;
  permissions: string[];
  lastLogin: string | null;
}

export type ModuleKey =
  | 'dashboard'
  | 'institutions'
  | 'repository'
  | 'requests'
  | 'reuse_engine'
  | 'form_builder'
  | 'school_portal'
  | 'excel'
  | 'analytics'
  | 'documents'
  | 'approvals'
  | 'notifications'
  | 'audit'
  | 'users'
  | 'settings'
  | 'security_center';

export type ReuseDecisionStatus =
  | 'REUSABLE'
  | 'UPDATE_REQUIRED'
  | 'DEFINITION_CONFLICT'
  | 'PERIOD_CONFLICT'
  | 'SCOPE_CONFLICT'
  | 'PERMISSION_DENIED'
  | 'NO_RECORD'
  | 'REVIEW_REQUIRED';

export interface Institution {
  id: string;
  code: string;
  name: string;
  category: string;
  level: string;
  gender: string;
  county: string;
  subCounty: string;
  zone: string;
  physicalLocation: string;
  contactEmail: string;
  contactPhone: string;
  headTeacher: string;
  status: 'Active' | 'Pending Verification' | 'Inactive';
  registeredAt: string;
  isSynthetic: boolean;
}

export interface DatasetField {
  id: string;
  datasetId: string;
  indicatorKey: string;
  label: string;
  definition: string;
  dataType: string;
  unit: string;
}

export interface Dataset {
  id: string;
  code: string;
  name: string;
  domain: string;
  description: string;
  ownerName: string;
  reportingPeriod: string;
  freshnessDays: number;
  classification: string;
  verificationStatus: 'Verified' | 'Pending Verification' | 'Flagged';
  approvalStatus: 'Approved' | 'Pending Approval' | 'Returned';
  sourceSystem: string;
  version: number;
  submissionDate: string;
  lastUpdatedAt: string;
  recordCount?: number;
  fields?: DatasetField[];
}

export interface DataRecordItem {
  id: string;
  datasetId: string;
  datasetName?: string;
  institutionId: string;
  institutionCode?: string;
  institutionName?: string;
  zone?: string;
  indicatorKey: string;
  indicatorLabel?: string;
  valueText: string;
  unit: string;
  reportingPeriod: string;
  definition: string;
  sourceType: string;
  submittedBy: string;
  submittedAt: string;
  verifiedBy: string | null;
  verifiedAt: string | null;
  isVerified: boolean;
  approvalStatus: string;
  freshnessDate: string;
  version: number;
}

export interface ReuseAssessmentRow {
  institutionId: string;
  institutionCode: string;
  institutionName: string;
  zone: string;
  indicatorKey: string;
  indicatorLabel: string;
  requestedPeriod: string;
  requestedUnit: string;
  requestedDefinition: string;
  existingRecordId: string | null;
  existingDatasetName: string | null;
  existingValue: string | null;
  existingUnit: string | null;
  existingPeriod: string | null;
  existingFreshnessDate: string | null;
  isVerified: boolean;
  approvalStatus: string | null;
  decisionStatus: ReuseDecisionStatus;
  reason: string;
  recommendedAction: 'REUSE_APPROVED' | 'REQUEST_UPDATE' | 'COLLECT_MISSING' | 'HUMAN_REVIEW' | 'BLOCKED';
}

export interface ReuseAssessmentReport {
  assessedAt: string;
  reportingPeriod: string;
  totalChecks: number;
  counts: Record<ReuseDecisionStatus, number>;
  reuseSavingsPercent: number;
  estimatedHoursSaved: number;
  rows: ReuseAssessmentRow[];
}

export interface DataRequestItem {
  id: string;
  referenceCode: string;
  title: string;
  department: string;
  ownerUserId: string;
  ownerName: string;
  purpose: string;
  reportingPeriod: string;
  targetScope: {
    county: string;
    subCounty: string;
    zones: string[];
    categories: string[];
  };
  requiredIndicators: Array<{
    indicatorKey: string;
    label: string;
    definition: string;
    unit: string;
    dataType: string;
  }>;
  deadline: string;
  outputFormat: string;
  classification: string;
  accessPermissions: string;
  status:
    | 'Draft'
    | 'Pending Approval'
    | 'Approved'
    | 'Published'
    | 'In Progress'
    | 'Completed'
    | 'Closed'
    | 'Archived';
  reuseSummary: ReuseAssessmentReport | null;
  linkedFormId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FormFieldType =
  | 'short_text'
  | 'long_text'
  | 'integer'
  | 'decimal'
  | 'date'
  | 'dropdown'
  | 'radio'
  | 'checkboxes'
  | 'yes_no'
  | 'file'
  | 'calculated'
  | 'repeating_table';

export type FormLifecycleStatus =
  | 'DRAFT'
  | 'PREVIEW'
  | 'APPROVAL'
  | 'PUBLISHED'
  | 'OPEN FOR SUBMISSION'
  | 'CLOSED'
  | 'ARCHIVED';

export interface FormFieldDef {
  id: string;
  fieldKey: string;
  label: string;
  fieldType: FormFieldType;
  helpText?: string;
  required: boolean;
  validation?: {
    min?: number;
    max?: number;
    minLength?: number;
    maxLength?: number;
  };
  options?: string[];
  conditional?: {
    dependsOnKey: string;
    equalsValue: string;
  };
  formula?: string;
  tableColumns?: string[];
  indicatorKey?: string;
  sortOrder: number;
}

export interface FormDefinitionItem {
  id: string;
  code: string;
  title: string;
  department: string;
  description: string;
  dataRequestId: string | null;
  createdBy: string;
  currentVersion: number;
  lifecycleStatus: FormLifecycleStatus;
  reportingPeriod: string;
  deadline: string;
  targetZones: string[];
  fields: FormFieldDef[];
  versions: Array<{
    id: string;
    versionNumber: number;
    changeSummary: string;
    createdBy: string;
    createdAt: string;
    isPublished: boolean;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalItem {
  id: string;
  entityType: 'DataRequest' | 'FormVersion' | 'FormSubmission' | 'Dataset' | 'GeneratedReport';
  entityId: string;
  entityTitle: string;
  currentStage: string;
  assignedRole: string;
  requestedBy: string;
  requestedAt: string;
  reviewerName: string | null;
  reviewedAt: string | null;
  decision: 'Pending' | 'Approved' | 'Returned' | 'Rejected';
  comments: string;
  history: Array<{
    stage: string;
    actor: string;
    decision: string;
    comment: string;
    timestamp: string;
  }>;
}

export interface NotificationItem {
  id: string;
  userId: string;
  title: string;
  message: string;
  category: string;
  relatedModule: ModuleKey;
  relatedId: string | null;
  isRead: boolean;
  createdAt: string;
}

export interface AuditEventItem {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  action: string;
  relatedRecord: string;
  description: string;
  previousValue: unknown;
  newValue: unknown;
  createdAt: string;
}

export interface GeneratedReportItem {
  id: string;
  title: string;
  format: 'xlsx' | 'docx' | 'pdf' | 'pptx';
  reportingPeriod: string;
  dataAsAt: string;
  sourcesText: string;
  filters: Record<string, string>;
  templateVersion: string;
  approvalStatus: 'Draft' | 'Pending Approval' | 'Approved';
  preparedBy: string;
  dataRequestId: string | null;
  createdAt: string;
}
