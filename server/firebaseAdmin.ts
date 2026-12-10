import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(cfgPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
    if (!parsed.projectId || parsed.projectId === 'remixed-project-id') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function isFirebaseAuthConfigured(): boolean {
  return loadFirebaseConfig() !== null;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<DecodedIdToken> {
  const cfg = loadFirebaseConfig();
  if (!cfg) {
    throw new Error('Firebase authentication is not configured for this environment.');
  }
  const app = getApps().length
    ? getApp()
    : initializeApp({
        projectId: cfg.projectId,
      });
  // Verify signature and claims locally against Google public keys (no IAM role required)
  return getAuth(app).verifyIdToken(idToken);
}
