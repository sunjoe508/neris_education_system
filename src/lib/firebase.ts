import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firebase Firestore client appears offline; verify firebase-applet-config.json.');
    }
  }
}
void testConnection();

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export async function firebaseSignInWithGoogle(): Promise<FirebaseUser> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function firebaseSignUpWithEmail(params: {
  email: string;
  password: string;
  fullName: string;
}): Promise<FirebaseUser> {
  const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
  await updateProfile(cred.user, { displayName: params.fullName.trim() });
  await sendEmailVerification(cred.user, {
    url: window.location.origin,
  });
  return cred.user;
}

export async function firebaseSignInWithEmail(email: string, password: string): Promise<FirebaseUser> {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  await cred.user.reload();
  return cred.user;
}

export async function firebaseResendVerificationForCurrentUser(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Sign in with your email and password first so we can resend your confirmation link.');
  }
  await sendEmailVerification(auth.currentUser, {
    url: window.location.origin,
  });
}

export async function firebaseSendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim(), {
    url: window.location.origin,
  });
}

export async function firebaseSignOut(): Promise<void> {
  await signOut(auth);
}

export async function syncVerifiedProfileToFirestore(params: {
  uid: string;
  email: string;
  fullName: string;
  username: string;
  roleCode: string;
  designation: string;
  department: string;
  scopeLevel: string;
  scopeZone?: string | null;
  scopeInstitutionId?: string | null;
}): Promise<void> {
  if (!auth.currentUser || !auth.currentUser.emailVerified || params.roleCode === 'SYSTEM_ADMIN') {
    return;
  }
  const profilePath = `userProfiles/${params.uid}`;
  try {
    const batch = writeBatch(db);
    const profileData: Record<string, unknown> = {
      uid: params.uid,
      fullName: params.fullName.slice(0, 120),
      username: params.username.toLowerCase().slice(0, 32),
      roleCode: params.roleCode,
      designation: params.designation.slice(0, 80),
      department: params.department.slice(0, 120),
      scopeLevel: params.scopeLevel,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (params.scopeZone) profileData.scopeZone = params.scopeZone.slice(0, 40);
    if (params.scopeInstitutionId) profileData.scopeInstitutionId = params.scopeInstitutionId.slice(0, 64);

    batch.set(doc(db, 'userProfiles', params.uid), profileData);
    batch.set(doc(db, 'userProfiles', params.uid, 'private', 'contact'), {
      uid: params.uid,
      email: params.email.toLowerCase().slice(0, 160),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    // Non-fatal if profile already exists with immutable createdAt; log structured Firestore info
    if (error instanceof Error && error.message.includes('Missing or insufficient permissions')) {
      console.warn('Firestore profile sync skipped (already exists or permission check):', profilePath);
    } else {
      handleFirestoreError(error, OperationType.WRITE, profilePath);
    }
  }
}
