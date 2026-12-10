import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db.ts';

const EPHEMERAL_BACKUP_KEY = crypto.randomBytes(32);

function getBackupEncryptionKey(): Buffer {
  const configured =
    process.env.NERIS_BACKUP_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(`neris-backup:${configured}`).digest();
  }
  return EPHEMERAL_BACKUP_KEY;
}

function getBackupDir(): string {
  const dir = path.resolve(process.cwd(), 'data', 'backups');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function resolveBackupFile(filename: string): string {
  const baseDir = getBackupDir();
  const safeName = path.basename(filename);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid backup file path.');
  }
  return resolved;
}

const BACKUP_TABLES = [
  'administrative_areas',
  'roles',
  'permissions',
  'role_permissions',
  'institutions',
  'institution_history',
  'datasets',
  'dataset_fields',
  'data_records',
  'data_requests',
  'form_definitions',
  'form_versions',
  'form_fields',
  'form_assignments',
  'form_submissions',
  'submission_answers',
  'approvals',
  'notifications',
  'audit_events',
  'generated_reports',
  'system_settings',
  'security_incidents',
  'privacy_requests',
] as const;

export function createEncryptedBackup(createdBy: string): {
  id: string;
  filename: string;
  checksumSha256: string;
  sizeBytes: number;
  tableCount: number;
  rowCount: number;
  createdAt: string;
} {
  const now = new Date().toISOString();
  const id = `BKP-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const filename = `neris_backup_${now.slice(0, 10)}_${id.toLowerCase()}.enc.json`;
  const targetPath = resolveBackupFile(filename);

  const tables: Record<string, unknown[]> = {};
  let totalRows = 0;
  for (const tbl of BACKUP_TABLES) {
    const rows = db.prepare(`SELECT * FROM ${tbl}`).all() as unknown[];
    tables[tbl] = rows;
    totalRows += rows.length;
  }

  const snapshot = {
    schemaVersion: 'NERIS-v2.0',
    backupId: id,
    createdAt: now,
    createdBy,
    rpoHours: 4,
    rtoHours: 2,
    totalRows,
    tables,
  };

  const plaintext = Buffer.from(JSON.stringify(snapshot), 'utf8');
  const checksumSha256 = crypto.createHash('sha256').update(plaintext).digest('hex');

  const key = getBackupEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const envelope = {
    algorithm: 'aes-256-gcm',
    backupId: id,
    createdAt: now,
    checksumSha256,
    iv: iv.toString('hex'),
    authTag: authTag.toString('hex'),
    ciphertext: ciphertext.toString('base64'),
  };

  const serializedEnvelope = JSON.stringify(envelope);
  fs.writeFileSync(targetPath, serializedEnvelope, { mode: 0o600 });
  const sizeBytes = Buffer.byteLength(serializedEnvelope, 'utf8');

  db.prepare(
    `INSERT INTO backup_records (id, filename, format, checksum_sha256, encrypted, size_bytes, status, restore_tested_at, restore_verified, created_by, created_at)
     VALUES (?, ?, 'AES-256-GCM JSON', ?, 1, ?, 'Completed', NULL, 0, ?, ?)`
  ).run(id, filename, checksumSha256, sizeBytes, createdBy, now);

  return {
    id,
    filename,
    checksumSha256,
    sizeBytes,
    tableCount: BACKUP_TABLES.length,
    rowCount: totalRows,
    createdAt: now,
  };
}

export function verifyBackupRestoreIntegrity(backupId: string): {
  ok: boolean;
  backupId: string;
  verifiedAt: string;
  tableCount: number;
  rowCount: number;
  checksumMatch: boolean;
} {
  const row = db
    .prepare(`SELECT * FROM backup_records WHERE id = ?`)
    .get(backupId) as { id: string; filename: string; checksum_sha256: string } | undefined;
  if (!row) {
    throw new Error('Backup record not found.');
  }

  const filePath = resolveBackupFile(row.filename);
  if (!fs.existsSync(filePath)) {
    throw new Error('Encrypted backup file is missing from protected backup storage.');
  }

  const raw = fs.readFileSync(filePath, 'utf8');
  const envelope = JSON.parse(raw) as {
    algorithm: string;
    checksumSha256: string;
    iv: string;
    authTag: string;
    ciphertext: string;
  };
  if (envelope.algorithm !== 'aes-256-gcm') {
    throw new Error('Unsupported backup encryption algorithm.');
  }

  const key = getBackupEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'hex'));
  decipher.setAuthTag(Buffer.from(envelope.authTag, 'hex'));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]);

  const computedHash = crypto.createHash('sha256').update(plaintext).digest('hex');
  const checksumMatch = computedHash === row.checksum_sha256 && computedHash === envelope.checksumSha256;
  const parsed = JSON.parse(plaintext.toString('utf8')) as {
    totalRows: number;
    tables: Record<string, unknown[]>;
  };

  const verifiedAt = new Date().toISOString();
  db.prepare(
    `UPDATE backup_records SET restore_tested_at = ?, restore_verified = ?, status = ? WHERE id = ?`
  ).run(verifiedAt, checksumMatch ? 1 : 0, checksumMatch ? 'Restore Verified' : 'Integrity Failed', backupId);

  return {
    ok: checksumMatch,
    backupId,
    verifiedAt,
    tableCount: Object.keys(parsed.tables || {}).length,
    rowCount: parsed.totalRows || 0,
    checksumMatch,
  };
}

export function readEncryptedBackupEnvelope(backupId: string): { filename: string; content: Buffer } {
  const row = db
    .prepare(`SELECT filename FROM backup_records WHERE id = ?`)
    .get(backupId) as { filename: string } | undefined;
  if (!row) {
    throw new Error('Backup record not found.');
  }
  const filePath = resolveBackupFile(row.filename);
  if (!fs.existsSync(filePath)) {
    throw new Error('Encrypted backup file unavailable.');
  }
  return {
    filename: path.basename(row.filename),
    content: fs.readFileSync(filePath),
  };
}
