import crypto from 'node:crypto';
import { db } from './db.ts';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const EPHEMERAL_MFA_KEY = crypto.randomBytes(32);

function getMfaEncryptionKey(): Buffer {
  const configured = process.env.NERIS_MFA_ENCRYPTION_KEY?.trim() || process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(`neris-mfa:${configured}`).digest();
  }
  return EPHEMERAL_MFA_KEY;
}

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str: string): Buffer {
  const cleaned = str.toUpperCase().replace(/=+$/, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Invalid Base32 secret character.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(params: { secret: string; accountName: string; issuer?: string }): string {
  const issuer = params.issuer || 'NERIS';
  const label = encodeURIComponent(`${issuer}:${params.accountName}`);
  return `otpauth://totp/${label}?secret=${encodeURIComponent(params.secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpCode(secretBase32: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, candidate: string, windowSteps = 1): boolean {
  const clean = candidate.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const now = Date.now();
  const candidateBuf = Buffer.from(clean, 'utf8');
  for (let drift = -windowSteps; drift <= windowSteps; drift++) {
    const expected = computeTotpCode(secretBase32, now + drift * 30_000);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (crypto.timingSafeEqual(candidateBuf, expectedBuf)) {
      return true;
    }
  }
  return false;
}

export function encryptMfaSecret(secretBase32: string): string {
  const key = getMfaEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptMfaSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) throw new Error('Malformed encrypted MFA secret.');
  const [ivHex, tagHex, encHex] = parts;
  const key = getMfaEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const plain = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
  return plain.toString('utf8');
}

export function hashRecoveryCode(code: string): string {
  const normalized = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return crypto.createHash('sha256').update(`neris-recovery:${normalized}`).digest('hex');
}

export function generateAndStoreRecoveryCodes(userId: string, count = 8): string[] {
  db.prepare(`DELETE FROM user_mfa_recovery_codes WHERE user_id = ?`).run(userId);
  const plainCodes: string[] = [];
  const now = new Date().toISOString();
  const ins = db.prepare(
    `INSERT INTO user_mfa_recovery_codes (id, user_id, code_hash, used_at, created_at) VALUES (?, ?, ?, NULL, ?)`
  );
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plainCodes.push(formatted);
    ins.run(`MRC-${crypto.randomUUID().slice(0, 8)}`, userId, hashRecoveryCode(formatted), now);
  }
  return plainCodes;
}

export function consumeRecoveryCode(userId: string, candidate: string): boolean {
  const targetHash = hashRecoveryCode(candidate);
  const row = db
    .prepare(
      `SELECT id FROM user_mfa_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1`
    )
    .get(userId, targetHash) as { id: string } | undefined;
  if (!row) return false;
  const res = db
    .prepare(`UPDATE user_mfa_recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL`)
    .run(new Date().toISOString(), row.id);
  return res.changes === 1;
}

export function createMfaChallenge(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 5 * 60 * 1000);
  db.prepare(`DELETE FROM mfa_challenges WHERE expires_at < ?`).run(now.toISOString());
  db.prepare(
    `INSERT INTO mfa_challenges (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).run(tokenHash, userId, expires.toISOString(), now.toISOString());
  return rawToken;
}

export function resolveMfaChallenge(rawToken: string): { userId: string; tokenHash: string } | null {
  if (!/^[0-9a-f]{64}$/i.test(rawToken)) return null;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const row = db
    .prepare(`SELECT user_id, expires_at FROM mfa_challenges WHERE token_hash = ?`)
    .get(tokenHash) as { user_id: string; expires_at: string } | undefined;
  if (!row || new Date(row.expires_at).getTime() < Date.now()) {
    if (row) db.prepare(`DELETE FROM mfa_challenges WHERE token_hash = ?`).run(tokenHash);
    return null;
  }
  return { userId: row.user_id, tokenHash };
}
