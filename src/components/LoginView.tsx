import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MailCheck,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import {
  FIREBASE_PROJECT_ID,
  auth,
  firebaseResendVerificationForCurrentUser,
  firebaseSendPasswordReset,
  firebaseSignInWithEmail,
  firebaseSignInWithGoogle,
  firebaseSignOut,
  firebaseSignUpWithEmail,
  syncVerifiedProfileToFirestore,
} from '../lib/firebase';
import type { AuthUser } from '../types/neris';
import { NerisLogo } from './NerisLogo';
import bankingBackdropUrl from '../assets/images/neris_banking_backdrop_1796916798402.jpg';

interface DesignationOption {
  roleCode: string;
  designation: string;
  scopeLevel: string;
  dutiesSummary: string;
}

interface InstitutionOption {
  id: string;
  code: string;
  name: string;
  zone: string;
  category: string;
}

interface LoginViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

type AuthStep =
  | 'identify'
  | 'password'
  | 'register_account'
  | 'register_role'
  | 'verify'
  | 'forgot_password'
  | 'admin_setup'
  | 'mfa'
  | 'onboarding';

function mapFirebaseError(err: unknown): { message: string; code?: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const codeMatch = raw.match(/\((auth\/[a-z0-9-]+)\)/i);
  const code = codeMatch?.[1]?.toLowerCase();

  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      message:
        'Email/Password sign-up is not yet enabled in the Firebase Authentication console for this project. You can sign in immediately with Google below, or enable the Email/Password provider in Firebase Console.',
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      code,
      message:
        'An account with this email address already exists. Please sign in or reset your password.',
    };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return { code, message: 'Invalid email or password. Please verify your credentials.' };
  }
  if (code === 'auth/weak-password') {
    return {
      code,
      message:
        'Password is too weak. Use at least 10 characters with uppercase, lowercase, and a number.',
    };
  }
  if (code === 'auth/too-many-requests') {
    return { code, message: 'Too many requests. Please wait a moment before trying again.' };
  }
  if (code === 'auth/popup-closed-by-user') {
    return {
      code,
      message: 'Google sign-in window was closed before completing authentication.',
    };
  }
  return { code, message: raw };
}

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [step, setStep] = useState<AuthStep>('identify');

  // Sign-In State
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [emailProviderNotice, setEmailProviderNotice] = useState(false);
  const [needsVerifyEmail, setNeedsVerifyEmail] = useState<string | null>(null);

  // Forgot Password State
  const [resetEmail, setResetEmail] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetNotice, setResetNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Registration Metadata
  const [designations, setDesignations] = useState<DesignationOption[]>([]);
  const [zones, setZones] = useState<string[]>(['Kabare', 'Baragwi', 'Ngariama', 'Kianyaga']);
  const [institutions, setInstitutions] = useState<InstitutionOption[]>([]);

  // Registration Form State
  const [regFullName, setRegFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regRoleCode, setRegRoleCode] = useState('ZONAL_OFFICER');
  const [regDepartment, setRegDepartment] = useState('');
  const [regZone, setRegZone] = useState('Kabare');
  const [regInstitutionId, setRegInstitutionId] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirm, setShowRegConfirm] = useState(false);
  const [regLoading, setRegLoading] = useState(false);

  // Verification State
  const [pendingEmail, setPendingEmail] = useState('');
  const [verifyFeedback, setVerifyFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [verifyLoading, setVerifyLoading] = useState(false);

  // First-time Google / Firebase Designation Onboarding State
  const [onboardingData, setOnboardingData] = useState<{
    idToken: string;
    email: string;
    displayName: string;
  } | null>(null);

  // One-time System Administrator first-run bootstrap state
  const [adminSetupRequired, setAdminSetupRequired] = useState(false);
  const [adminSetupPassword, setAdminSetupPassword] = useState('');
  const [adminSetupConfirm, setAdminSetupConfirm] = useState('');
  const [showAdminPass, setShowAdminPass] = useState(false);
  const [adminSetupLoading, setAdminSetupLoading] = useState(false);
  const [adminSetupNotice, setAdminSetupNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Two-Factor (TOTP / Recovery Code) challenge state
  const [mfaChallenge, setMfaChallenge] = useState<{
    token: string;
    designation: string;
    username: string;
    firebaseUid?: string;
  } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  useEffect(() => {
    apiFetch<{
      designations: DesignationOption[];
      zones: string[];
      institutions: InstitutionOption[];
    }>('/api/auth/registration-options')
      .then((res) => {
        setDesignations(res.designations);
        setZones(res.zones);
        setInstitutions(res.institutions);
        if (res.institutions.length > 0) {
          setRegInstitutionId(res.institutions[0].id);
        }
      })
      .catch(() => {});

    apiFetch<{ setupRequired: boolean; envConfigured: boolean }>('/api/auth/admin-setup-status')
      .then((res) => {
        setAdminSetupRequired(Boolean(res.setupRequired));
      })
      .catch(() => {});
  }, []);

  function clearAlerts() {
    setError(null);
    setStatusBanner(null);
    setEmailProviderNotice(false);
    setNeedsVerifyEmail(null);
  }

  async function finalizeFirebaseLogin(idToken: string, firebaseUid: string) {
    const res = await apiFetch<{
      token?: string;
      user?: AuthUser;
      mfaRequired?: boolean;
      mfaChallengeToken?: string;
      designation?: string;
      username?: string;
      needsOnboarding?: boolean;
      email?: string;
      displayName?: string;
    }>('/api/auth/firebase-session', {
      method: 'POST',
      body: JSON.stringify({ idToken }),
    });

    if (res.mfaRequired && res.mfaChallengeToken) {
      setMfaChallenge({
        token: res.mfaChallengeToken,
        designation: res.designation || 'Institutional Account',
        username: res.username || '',
        firebaseUid,
      });
      setMfaCode('');
      setStep('mfa');
      return;
    }

    if (res.needsOnboarding && res.email) {
      setOnboardingData({
        idToken,
        email: res.email,
        displayName: res.displayName || '',
      });
      setRegFullName(res.displayName || '');
      setRegUsername(res.email.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase());
      setStep('onboarding');
      return;
    }

    if (res.token && res.user) {
      setAuthToken(res.token);
      await syncVerifiedProfileToFirestore({
        uid: firebaseUid,
        email: res.user.email,
        fullName: res.user.fullName,
        username: res.user.username,
        roleCode: res.user.roleCode,
        designation: res.user.designation,
        department: res.user.department,
        scopeLevel: res.user.scopeLevel,
        scopeZone: res.user.scopeZone,
        scopeInstitutionId: res.user.scopeInstitutionId,
      });
      onAuthenticated(res.user);
    }
  }

  async function handleGoogleSignIn() {
    clearAlerts();
    setLoading(true);
    try {
      const fbUser = await firebaseSignInWithGoogle();
      const idToken = await fbUser.getIdToken(true);
      await finalizeFirebaseLogin(idToken, fbUser.uid);
    } catch (err) {
      const mapped = mapFirebaseError(err);
      setError(mapped.message);
    } finally {
      setLoading(false);
    }
  }

  function handleIdentifyContinue(e: React.FormEvent) {
    e.preventDefault();
    clearAlerts();
    const trimmed = identifier.trim();
    if (!trimmed) {
      setError('Enter your institutional email address or System Admin username.');
      return;
    }
    const cleanId = trimmed.toLowerCase();
    const isSysAdmin = cleanId === 'sysadmin' || cleanId === 'admin@neris.demo';

    if (!isSysAdmin && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanId)) {
      setError('Enter a valid email address (for example name@education.go.ke) or sysadmin.');
      return;
    }

    if (isSysAdmin && adminSetupRequired) {
      setAdminSetupNotice(null);
      setStep('admin_setup');
      return;
    }

    if (!isSysAdmin) {
      setRegEmail(cleanId);
      setResetEmail(cleanId);
      if (!regUsername) {
        setRegUsername(cleanId.split('@')[0].replace(/[^a-z0-9._-]/gi, '').toLowerCase());
      }
    }

    setPassword('');
    setShowPassword(false);
    setStep('password');
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    clearAlerts();
    setLoading(true);

    const cleanId = identifier.trim().toLowerCase();

    try {
      if (cleanId === 'sysadmin' || cleanId === 'admin@neris.demo') {
        const res = await apiFetch<{
          token?: string;
          user?: AuthUser;
          mfaRequired?: boolean;
          mfaChallengeToken?: string;
          designation?: string;
          username?: string;
        }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier, password }),
        });
        if (res.mfaRequired && res.mfaChallengeToken) {
          setMfaChallenge({
            token: res.mfaChallengeToken,
            designation: res.designation || 'System Administrator',
            username: res.username || 'sysadmin',
          });
          setMfaCode('');
          setStep('mfa');
          return;
        }
        if (res.token && res.user) {
          setAuthToken(res.token);
          onAuthenticated(res.user);
        }
        return;
      }

      const fbUser = await firebaseSignInWithEmail(cleanId, password);
      if (!fbUser.emailVerified) {
        setPendingEmail(fbUser.email || cleanId);
        setNeedsVerifyEmail(fbUser.email || cleanId);
        setError(
          `Your email (${fbUser.email || cleanId}) has not been verified yet. Click the verification link sent to your inbox, then sign in again.`
        );
        return;
      }

      const idToken = await fbUser.getIdToken(true);
      await finalizeFirebaseLogin(idToken, fbUser.uid);
    } catch (err) {
      const mapped = mapFirebaseError(err);
      if (mapped.code === 'auth/operation-not-allowed') {
        setEmailProviderNotice(true);
      }
      if (mapped.message.toLowerCase().includes('not been claimed')) {
        setAdminSetupRequired(true);
        setStep('admin_setup');
      }
      setError(mapped.message);
    } finally {
      setLoading(false);
    }
  }

  function handleRegisterStep1Continue(e: React.FormEvent) {
    e.preventDefault();
    clearAlerts();

    if (!regFullName.trim() || !regEmail.trim() || !regUsername.trim()) {
      setError('Complete your full official name, email address, and username to continue.');
      return;
    }

    if (regPassword !== regConfirmPassword) {
      setError('Passwords do not match. Please check both password fields.');
      return;
    }

    if (
      regPassword.length < 10 ||
      !/[A-Z]/.test(regPassword) ||
      !/[a-z]/.test(regPassword) ||
      !/[0-9]/.test(regPassword)
    ) {
      setError('Password must be at least 10 characters and include uppercase, lowercase, and a number.');
      return;
    }

    setStep('register_role');
  }

  async function handleRegisterSubmit(e: React.FormEvent) {
    e.preventDefault();
    clearAlerts();
    setRegLoading(true);
    try {
      const fbUser = await firebaseSignUpWithEmail({
        email: regEmail,
        password: regPassword,
        fullName: regFullName,
      });

      const idToken = await fbUser.getIdToken();
      await apiFetch('/api/auth/firebase-pending-profile', {
        method: 'POST',
        body: JSON.stringify({
          idToken,
          fullName: regFullName,
          username: regUsername,
          roleCode: regRoleCode,
          department: regDepartment,
          scopeZone: regRoleCode === 'ZONAL_OFFICER' ? regZone : undefined,
          scopeInstitutionId: regRoleCode === 'SCHOOL_USER' ? regInstitutionId : undefined,
        }),
      });

      await firebaseSignOut();

      const cleanEmail = regEmail.trim().toLowerCase();
      setPendingEmail(cleanEmail);
      setIdentifier(cleanEmail);
      setVerifyFeedback({
        type: 'info',
        text: `A confirmation link has been sent to ${cleanEmail}. Open your inbox (or Spam/Junk folder), click the link to confirm your email, then sign in.`,
      });
      setStep('verify');
      setRegPassword('');
      setRegConfirmPassword('');
    } catch (err) {
      const mapped = mapFirebaseError(err);
      if (mapped.code === 'auth/operation-not-allowed') {
        setEmailProviderNotice(true);
      }
      setError(mapped.message);
    } finally {
      setRegLoading(false);
    }
  }

  async function handleCompleteOnboarding(e: React.FormEvent) {
    e.preventDefault();
    if (!onboardingData || !auth.currentUser) return;
    clearAlerts();
    setLoading(true);
    try {
      const freshToken = await auth.currentUser.getIdToken(true);
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/firebase-session', {
        method: 'POST',
        body: JSON.stringify({
          idToken: freshToken,
          profile: {
            fullName: regFullName,
            username: regUsername,
            roleCode: regRoleCode,
            department: regDepartment,
            scopeZone: regRoleCode === 'ZONAL_OFFICER' ? regZone : undefined,
            scopeInstitutionId: regRoleCode === 'SCHOOL_USER' ? regInstitutionId : undefined,
          },
        }),
      });
      if (res.token && res.user) {
        setAuthToken(res.token);
        await syncVerifiedProfileToFirestore({
          uid: auth.currentUser.uid,
          email: res.user.email,
          fullName: res.user.fullName,
          username: res.user.username,
          roleCode: res.user.roleCode,
          designation: res.user.designation,
          department: res.user.department,
          scopeLevel: res.user.scopeLevel,
          scopeZone: res.user.scopeZone,
          scopeInstitutionId: res.user.scopeInstitutionId,
        });
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save designation profile.');
    } finally {
      setLoading(false);
    }
  }

  async function handleCheckVerifiedAndSignIn() {
    setVerifyLoading(true);
    setVerifyFeedback(null);
    try {
      if (!auth.currentUser) {
        setStep('password');
        setStatusBanner(
          'Once you click the verification link in your inbox, enter your password below to sign in.'
        );
        return;
      }
      await auth.currentUser.reload();
      if (!auth.currentUser.emailVerified) {
        setVerifyFeedback({
          type: 'error',
          text: `Email (${auth.currentUser.email}) is still unconfirmed. Click the verification link in your inbox, then check again.`,
        });
        return;
      }
      const idToken = await auth.currentUser.getIdToken(true);
      await finalizeFirebaseLogin(idToken, auth.currentUser.uid);
    } catch (err) {
      setVerifyFeedback({ type: 'error', text: mapFirebaseError(err).message });
    } finally {
      setVerifyLoading(false);
    }
  }

  async function handleResendVerification() {
    setVerifyLoading(true);
    setVerifyFeedback(null);
    try {
      await firebaseResendVerificationForCurrentUser();
      setVerifyFeedback({
        type: 'success',
        text: `A fresh verification link was sent to ${auth.currentUser?.email || pendingEmail}. Check your inbox and Spam folder.`,
      });
    } catch (err) {
      setVerifyFeedback({ type: 'error', text: mapFirebaseError(err).message });
    } finally {
      setVerifyLoading(false);
    }
  }

  async function handleForgotSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!resetEmail.trim()) return;
    setResetNotice(null);
    setResetLoading(true);
    try {
      await firebaseSendPasswordReset(resetEmail);
      setResetNotice({
        type: 'success',
        text: `Password reset email sent to ${resetEmail.trim()}. Follow the link in your inbox to set a new password.`,
      });
    } catch (err) {
      setResetNotice({ type: 'error', text: mapFirebaseError(err).message });
    } finally {
      setResetLoading(false);
    }
  }

  async function handleAdminSetupSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAdminSetupNotice(null);
    if (adminSetupPassword !== adminSetupConfirm) {
      setAdminSetupNotice({ type: 'error', text: 'Administrator passwords do not match.' });
      return;
    }
    if (
      adminSetupPassword.length < 10 ||
      !/[A-Z]/.test(adminSetupPassword) ||
      !/[a-z]/.test(adminSetupPassword) ||
      !/[0-9]/.test(adminSetupPassword)
    ) {
      setAdminSetupNotice({
        type: 'error',
        text: 'Use at least 10 characters including uppercase, lowercase, and a number.',
      });
      return;
    }
    setAdminSetupLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; message: string }>('/api/auth/admin-setup', {
        method: 'POST',
        body: JSON.stringify({ password: adminSetupPassword }),
      });
      setAdminSetupRequired(false);
      setAdminSetupPassword('');
      setAdminSetupConfirm('');
      setIdentifier('sysadmin');
      setPassword('');
      clearAlerts();
      setStatusBanner(res.message || 'System Administrator password configured. Enter it below to sign in.');
      setStep('password');
    } catch (err) {
      setAdminSetupNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to complete administrator setup.',
      });
    } finally {
      setAdminSetupLoading(false);
    }
  }

  async function handleMfaChallengeSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaChallenge) return;
    clearAlerts();
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify({ mfaChallengeToken: mfaChallenge.token, code: mfaCode }),
      });
      setAuthToken(res.token);
      if (mfaChallenge.firebaseUid) {
        await syncVerifiedProfileToFirestore({
          uid: mfaChallenge.firebaseUid,
          email: res.user.email,
          fullName: res.user.fullName,
          username: res.user.username,
          roleCode: res.user.roleCode,
          designation: res.user.designation,
          department: res.user.department,
          scopeLevel: res.user.scopeLevel,
          scopeZone: res.user.scopeZone,
          scopeInstitutionId: res.user.scopeInstitutionId,
        });
      }
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  }

  const selectedDesignation = designations.find((d) => d.roleCode === regRoleCode);
  const cleanIdentifier = identifier.trim().toLowerCase();
  const isSysAdminIdentifier = cleanIdentifier === 'sysadmin' || cleanIdentifier === 'admin@neris.demo';

  const pwChecks = {
    length: regPassword.length >= 10,
    upper: /[A-Z]/.test(regPassword),
    lower: /[a-z]/.test(regPassword),
    digit: /[0-9]/.test(regPassword),
  };

  function getHeaderCopy(): { title: string; subtitle: string } {
    switch (step) {
      case 'identify':
        return {
          title: 'Welcome to NERIS',
          subtitle: 'Type your email address to log in or create an institutional account.',
        };
      case 'password':
        return {
          title: isSysAdminIdentifier ? 'Administrator Sign-In' : 'Welcome back',
          subtitle: 'Enter your password to open your NERIS workspace.',
        };
      case 'register_account':
        return {
          title: 'Create your account',
          subtitle: 'Step 1 of 2 · Official details and account password',
        };
      case 'register_role':
        return {
          title: 'Select your designation',
          subtitle: 'Step 2 of 2 · Institutional role and pilot jurisdiction',
        };
      case 'verify':
        return {
          title: 'Confirm your email',
          subtitle: 'Click the verification link sent to your inbox to activate access.',
        };
      case 'forgot_password':
        return {
          title: 'Reset your password',
          subtitle: 'We will send a secure password reset link to your email.',
        };
      case 'admin_setup':
        return {
          title: 'System Administrator Setup',
          subtitle: 'Set the initial sysadmin password once before first sign-in.',
        };
      case 'mfa':
        return {
          title: 'Two-factor verification',
          subtitle: 'Confirm your identity with your authenticator or recovery code.',
        };
      case 'onboarding':
        return {
          title: 'Complete your profile',
          subtitle: 'Choose your official NERIS designation and pilot jurisdiction.',
        };
    }
  }

  const headerCopy = getHeaderCopy();

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#061834] flex flex-col justify-between text-slate-900">
      {/* I&M Bank-Inspired Executive Corporate Architectural & Luminous Sapphire Backdrop */}
      <div className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden" aria-hidden="true">
        <img
          src={bankingBackdropUrl}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover object-center scale-[1.03]"
        />
        {/* Deep Sapphire to Luminous Azure-Teal Atmospheric Scrim */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(125deg, rgba(5, 22, 51, 0.88) 0%, rgba(9, 44, 96, 0.72) 48%, rgba(11, 86, 102, 0.76) 100%)',
          }}
        />
        {/* Subtle Architectural Diagonal Light Ribbons */}
        <svg
          className="absolute inset-0 w-full h-full opacity-35"
          viewBox="0 0 1440 900"
          preserveAspectRatio="none"
        >
          <defs>
            <linearGradient id="imbank-wave-1" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.28" />
              <stop offset="55%" stopColor="#0EA5E9" stopOpacity="0.06" />
              <stop offset="100%" stopColor="#2DD4BF" stopOpacity="0.22" />
            </linearGradient>
            <linearGradient id="imbank-wave-2" x1="100%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#2DD4BF" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <path d="M-120 740C280 510 610 620 960 390C1190 240 1350 110 1560 -20L1560 940L-120 940Z" fill="url(#imbank-wave-1)" />
          <path d="M-80 260C240 110 520 20 880 -40L1520 -40C1280 260 980 410 620 510C310 595 90 730 -80 860Z" fill="url(#imbank-wave-2)" />
        </svg>
        {/* Crisp Soft Horizon Glow Behind Center Card */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 48%, rgba(56, 189, 248, 0.16) 0%, rgba(6, 24, 52, 0) 60%)',
          }}
        />
      </div>

      {/* Frosted Sapphire Top Institutional Bar */}
      <header className="relative z-10 w-full bg-[#061834]/65 backdrop-blur-md border-b border-white/15 px-6 py-3 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-200">
        <div className="flex items-center gap-3 whitespace-nowrap">
          <NerisLogo size="sm" variant="emblem" />
          <span className="font-display font-bold text-white tracking-tight text-sm">NERIS</span>
          <span aria-hidden="true" className="text-white/30">
            ·
          </span>
          <span className="hidden sm:inline text-slate-300">
            One Trusted Source of Data. Less Repetition. Better Decisions.
          </span>
        </div>
        <div className="text-slate-300 whitespace-nowrap">
          Concept Creator &amp; Originator:{' '}
          <span className="font-semibold text-white">Joseph Mungai</span>
        </div>
      </header>

      {/* Centered Single-Column Jumia-Style Authentication Card Floating Over I&M Backdrop */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-[448px]">
          <div className="bg-white/98 backdrop-blur-sm border border-white/90 rounded-2xl shadow-[0_26px_65px_-16px_rgba(3,15,38,0.72)] px-6 py-8 sm:px-8 sm:py-9">
            {/* Centered Custom NERIS Crest Logo + Welcome Headline */}
            <div className="text-center mb-7">
              <div className="flex justify-center mb-4">
                <NerisLogo size="lg" variant="emblem" />
              </div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#0B1F3A] text-balance">
                {headerCopy.title}
              </h1>
              <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{headerCopy.subtitle}</p>
            </div>

            {/* Informational Banner */}
            {statusBanner && (
              <div className="mb-5 p-3.5 bg-teal-50 border border-teal-200 rounded-lg text-xs text-teal-900 flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-teal-700" />
                <span>{statusBanner}</span>
              </div>
            )}

            {/* Shared Error Alert */}
            {error && (
              <div className="mb-5 p-3.5 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 space-y-2">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
                {needsVerifyEmail && (
                  <div className="flex flex-wrap gap-4 pl-6">
                    <button
                      type="button"
                      onClick={handleResendVerification}
                      className="font-semibold text-teal-800 underline hover:text-teal-950"
                    >
                      Resend verification email
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearAlerts();
                        setStep('verify');
                      }}
                      className="font-semibold text-[#0B1F3A] underline"
                    >
                      Open confirmation status
                    </button>
                  </div>
                )}
                {emailProviderNotice && (
                  <div className="pl-6 pt-1 text-[11px] text-rose-900 space-y-1">
                    <div>
                      Enable Email/Password authentication in Firebase project{' '}
                      <span className="font-mono">{FIREBASE_PROJECT_ID}</span>:
                    </div>
                    <a
                      href={`https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/providers`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold underline text-[#0B1F3A]"
                    >
                      <span>Open Firebase Authentication Providers</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>
            )}

            {/* STEP 1: IDENTIFY (JUMIA WELCOME SCREEN) */}
            {step === 'identify' && (
              <div className="space-y-5">
                <form onSubmit={handleIdentifyContinue} className="space-y-4">
                  <div>
                    <label
                      htmlFor="neris-identifier"
                      className="block text-xs font-semibold text-slate-700 mb-1.5"
                    >
                      Email address or admin username
                    </label>
                    <input
                      id="neris-identifier"
                      type="text"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="name@education.go.ke or sysadmin"
                      autoComplete="username"
                      autoFocus
                      className="w-full h-12 px-3.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:border-[#0F766E] transition-colors"
                      required
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full h-12 px-5 bg-[#0B1F3A] hover:bg-[#13315C] active:scale-[0.99] text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <span>Continue</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                <div className="relative flex items-center py-1">
                  <div className="flex-grow border-t border-slate-200" />
                  <span className="px-3 text-xs text-slate-400">or</span>
                  <div className="flex-grow border-t border-slate-200" />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  className="w-full h-12 px-5 border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-sm font-semibold rounded-lg flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  <GoogleMark />
                  <span>{loading ? 'Connecting to Google...' : 'Continue with Google'}</span>
                </button>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">New to NERIS?</span>
                  <div className="flex items-center gap-4">
                    <button
                      type="button"
                      onClick={() => {
                        clearAlerts();
                        setStep('register_account');
                      }}
                      className="font-semibold text-[#0F766E] hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Create an account
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        clearAlerts();
                        setStep('verify');
                      }}
                      className="font-medium text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Confirm email
                    </button>
                  </div>
                </div>

                {adminSetupRequired && (
                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        clearAlerts();
                        setAdminSetupNotice(null);
                        setStep('admin_setup');
                      }}
                      className="text-xs font-semibold text-[#0B1F3A] hover:underline cursor-pointer"
                    >
                      First-time System Administrator? Set initial password
                    </button>
                  </div>
                )}

                <p className="text-[11px] text-center text-slate-500 leading-relaxed pt-1">
                  Kirinyaga East Pilot · Synthetic demonstration data only. Access is scoped by
                  verified designation and geographical boundaries.
                </p>
              </div>
            )}

            {/* STEP 2: PASSWORD ENTRY */}
            {step === 'password' && (
              <form onSubmit={handleSignIn} className="space-y-4">
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                  <span className="font-medium text-slate-800 truncate">{identifier.trim()}</span>
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setPassword('');
                      setStep('identify');
                    }}
                    className="font-semibold text-[#0F766E] hover:underline shrink-0 cursor-pointer"
                  >
                    Change
                  </button>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="neris-password"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Password
                    </label>
                    {!isSysAdminIdentifier && (
                      <button
                        type="button"
                        onClick={() => {
                          clearAlerts();
                          setResetNotice(null);
                          setResetEmail(cleanIdentifier.includes('@') ? cleanIdentifier : '');
                          setStep('forgot_password');
                        }}
                        className="text-xs font-semibold text-[#0F766E] hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      id="neris-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      autoComplete="current-password"
                      autoFocus
                      className="w-full h-12 pl-3.5 pr-11 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:border-[#0F766E]"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-12 px-5 bg-[#0B1F3A] hover:bg-[#13315C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{loading ? 'Signing in...' : 'Sign In'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                {!isSysAdminIdentifier && (
                  <div className="pt-3 border-t border-slate-100 text-center text-xs text-slate-500">
                    New with this email?{' '}
                    <button
                      type="button"
                      onClick={() => {
                        clearAlerts();
                        setStep('register_account');
                      }}
                      className="font-semibold text-[#0F766E] hover:underline cursor-pointer"
                    >
                      Create a NERIS account
                    </button>
                  </div>
                )}
              </form>
            )}

            {/* REGISTER STEP 1 OF 2: PERSONAL & CREDENTIALS */}
            {step === 'register_account' && (
              <form onSubmit={handleRegisterStep1Continue} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Full official name
                  </label>
                  <input
                    type="text"
                    value={regFullName}
                    onChange={(e) => setRegFullName(e.target.value)}
                    placeholder="e.g. Joseph Mungai"
                    autoFocus
                    className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Valid email address
                  </label>
                  <input
                    type="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="name@education.go.ke"
                    className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">Username</label>
                  <input
                    type="text"
                    value={regUsername}
                    onChange={(e) => setRegUsername(e.target.value)}
                    placeholder="e.g. j.mungai"
                    className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                    required
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Password (at least 10 characters)
                  </label>
                  <div className="relative">
                    <input
                      type={showRegPassword ? 'text' : 'password'}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      minLength={10}
                      placeholder="Create a strong password"
                      className="w-full h-11 pl-3.5 pr-11 text-sm border border-slate-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegPassword(!showRegPassword)}
                      aria-label={showRegPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded cursor-pointer"
                    >
                      {showRegPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  {/* Clean inline password requirement indicators (no pills) */}
                  <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <span className={`flex items-center gap-1 ${pwChecks.length ? 'text-emerald-700 font-medium' : ''}`}>
                      <Check className="w-3 h-3 shrink-0" /> 10+ characters
                    </span>
                    <span className={`flex items-center gap-1 ${pwChecks.upper ? 'text-emerald-700 font-medium' : ''}`}>
                      <Check className="w-3 h-3 shrink-0" /> Uppercase letter
                    </span>
                    <span className={`flex items-center gap-1 ${pwChecks.lower ? 'text-emerald-700 font-medium' : ''}`}>
                      <Check className="w-3 h-3 shrink-0" /> Lowercase letter
                    </span>
                    <span className={`flex items-center gap-1 ${pwChecks.digit ? 'text-emerald-700 font-medium' : ''}`}>
                      <Check className="w-3 h-3 shrink-0" /> At least one number
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Confirm password
                  </label>
                  <div className="relative">
                    <input
                      type={showRegConfirm ? 'text' : 'password'}
                      value={regConfirmPassword}
                      onChange={(e) => setRegConfirmPassword(e.target.value)}
                      minLength={10}
                      placeholder="Re-enter your password"
                      className="w-full h-11 pl-3.5 pr-11 text-sm border border-slate-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowRegConfirm(!showRegConfirm)}
                      aria-label={showRegConfirm ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded cursor-pointer"
                    >
                      {showRegConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  className="w-full h-12 px-5 bg-[#0B1F3A] hover:bg-[#13315C] text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>Continue to Designation</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setStep('identify');
                    }}
                    className="text-xs font-semibold text-slate-600 hover:text-[#0B1F3A] hover:underline cursor-pointer"
                  >
                    Already have an account? Sign in
                  </button>
                </div>
              </form>
            )}

            {/* REGISTER STEP 2 OF 2: DESIGNATION & SCOPE */}
            {step === 'register_role' && (
              <form onSubmit={handleRegisterSubmit} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Official designation
                  </label>
                  <select
                    value={regRoleCode}
                    onChange={(e) => setRegRoleCode(e.target.value)}
                    className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                    required
                  >
                    {designations.map((d) => (
                      <option key={d.roleCode} value={d.roleCode}>
                        {d.designation}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedDesignation && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1">
                    <div className="font-semibold text-[#0B1F3A]">
                      {selectedDesignation.designation} ·{' '}
                      {selectedDesignation.scopeLevel.replace('_', '-')} scope
                    </div>
                    <p className="leading-relaxed text-slate-600">
                      {selectedDesignation.dutiesSummary}
                    </p>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Department / Office
                  </label>
                  <input
                    type="text"
                    value={regDepartment}
                    onChange={(e) => setRegDepartment(e.target.value)}
                    placeholder="e.g. Kirinyaga East Education Office"
                    className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                  />
                </div>

                {regRoleCode === 'ZONAL_OFFICER' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Assigned pilot zone
                    </label>
                    <select
                      value={regZone}
                      onChange={(e) => setRegZone(e.target.value)}
                      className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                      required
                    >
                      {zones.map((z) => (
                        <option key={z} value={z}>
                          {z} Zone
                        </option>
                      ))}
                    </select>
                  </div>
                ) : regRoleCode === 'SCHOOL_USER' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Assigned institution
                    </label>
                    <select
                      value={regInstitutionId}
                      onChange={(e) => setRegInstitutionId(e.target.value)}
                      className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                      required
                    >
                      {institutions.map((inst) => (
                        <option key={inst.id} value={inst.id}>
                          {inst.name} ({inst.zone})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Assigned jurisdiction
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={
                        regRoleCode === 'COUNTY_OFFICER'
                          ? 'Kirinyaga County'
                          : regRoleCode === 'SUB_COUNTY_OFFICER'
                          ? 'Kirinyaga East Sub-County'
                          : 'National Pilot Scope'
                      }
                      className="w-full h-11 px-3.5 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-600"
                    />
                  </div>
                )}

                <div className="flex gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setStep('register_account');
                    }}
                    className="h-12 px-4 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>
                  <button
                    type="submit"
                    disabled={regLoading}
                    className="flex-1 h-12 px-4 bg-[#0F766E] hover:bg-[#0D625B] disabled:opacity-60 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    <span>{regLoading ? 'Sending link...' : 'Create & Verify Email'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* EMAIL VERIFICATION STEP */}
            {step === 'verify' && (
              <div className="space-y-4 text-xs">
                {verifyFeedback && (
                  <div
                    className={`p-3.5 rounded-lg border flex items-start gap-2.5 ${
                      verifyFeedback.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : verifyFeedback.type === 'error'
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-sky-50 border-sky-200 text-sky-900'
                    }`}
                  >
                    {verifyFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <MailCheck className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{verifyFeedback.text}</span>
                  </div>
                )}

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-slate-700">
                  <div className="font-semibold text-slate-900">
                    {pendingEmail ? `Verification target: ${pendingEmail}` : 'Verify your email'}
                  </div>
                  <p>1. Open your email inbox (check Spam or Junk if needed).</p>
                  <p>
                    2. Click the verification link from{' '}
                    <span className="font-mono text-slate-900">
                      noreply@{FIREBASE_PROJECT_ID}.firebaseapp.com
                    </span>
                    .
                  </p>
                  <p>3. Return here to continue signing in.</p>
                </div>

                <button
                  type="button"
                  onClick={handleCheckVerifiedAndSignIn}
                  disabled={verifyLoading}
                  className="w-full h-12 px-5 bg-[#0B1F3A] hover:bg-[#13315C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {verifyLoading ? 'Checking status...' : 'Proceed to Sign In'}
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {auth.currentUser ? (
                    <button
                      type="button"
                      onClick={handleResendVerification}
                      disabled={verifyLoading}
                      className="font-semibold text-[#0F766E] hover:underline cursor-pointer"
                    >
                      Resend verification email
                    </button>
                  ) : (
                    <span />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setStep('identify');
                    }}
                    className="font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </div>
              </div>
            )}

            {/* FORGOT PASSWORD STEP */}
            {step === 'forgot_password' && (
              <form onSubmit={handleForgotSubmit} className="space-y-4 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Registered email address
                  </label>
                  <input
                    type="email"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="name@education.go.ke"
                    autoFocus
                    className="w-full h-12 px-3.5 text-sm border border-slate-300 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                    required
                  />
                </div>

                {resetNotice && (
                  <div
                    className={`p-3.5 rounded-lg border text-xs ${
                      resetNotice.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {resetNotice.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={resetLoading}
                  className="w-full h-12 px-5 bg-[#0B1F3A] hover:bg-[#13315C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {resetLoading ? 'Sending email...' : 'Send Password Reset Email'}
                </button>

                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setStep(identifier ? 'password' : 'identify');
                    }}
                    className="font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            )}

            {/* FIRST-RUN SYSTEM ADMINISTRATOR SETUP */}
            {step === 'admin_setup' && (
              <form onSubmit={handleAdminSetupSubmit} className="space-y-4 text-xs">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 leading-relaxed">
                  Account <span className="font-mono font-semibold text-slate-900">sysadmin</span>{' '}
                  has not been claimed yet. Once saved, this setup locks permanently.
                </div>

                {adminSetupNotice && (
                  <div
                    className={`p-3.5 rounded-lg border text-xs ${
                      adminSetupNotice.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                    }`}
                  >
                    {adminSetupNotice.text}
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Initial admin password (10+ chars, A-Z, a-z, 0-9)
                  </label>
                  <div className="relative">
                    <input
                      type={showAdminPass ? 'text' : 'password'}
                      value={adminSetupPassword}
                      onChange={(e) => setAdminSetupPassword(e.target.value)}
                      minLength={10}
                      autoFocus
                      className="w-full h-11 pl-3.5 pr-11 text-sm border border-slate-300 rounded-lg"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowAdminPass(!showAdminPass)}
                      aria-label={showAdminPass ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center text-slate-500 hover:text-slate-800 rounded cursor-pointer"
                    >
                      {showAdminPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Confirm admin password
                  </label>
                  <input
                    type={showAdminPass ? 'text' : 'password'}
                    value={adminSetupConfirm}
                    onChange={(e) => setAdminSetupConfirm(e.target.value)}
                    minLength={10}
                    className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={adminSetupLoading}
                  className="w-full h-12 px-5 bg-[#0B1F3A] hover:bg-[#13315C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg cursor-pointer"
                >
                  {adminSetupLoading ? 'Claiming Admin Access...' : 'Save Admin Password'}
                </button>

                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      clearAlerts();
                      setStep('identify');
                    }}
                    className="font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            )}

            {/* MFA VERIFICATION CHALLENGE */}
            {step === 'mfa' && mfaChallenge && (
              <form onSubmit={handleMfaChallengeSubmit} className="space-y-4 text-xs">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700 space-y-1">
                  <div className="font-semibold text-slate-900">
                    {mfaChallenge.username} · {mfaChallenge.designation}
                  </div>
                  <p>
                    Enter the 6-digit code from your authenticator app or an 8-character single-use
                    recovery code.
                  </p>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Verification code
                  </label>
                  <input
                    type="text"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder="123456 or ABCD-1234"
                    autoFocus
                    className="w-full h-12 px-4 text-base border border-slate-300 rounded-lg font-mono tracking-widest text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E]"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-12 px-5 bg-[#0B1F3A] hover:bg-[#13315C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 cursor-pointer"
                >
                  <span>{loading ? 'Verifying...' : 'Verify & Open NERIS'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="text-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setMfaChallenge(null);
                      setMfaCode('');
                      clearAlerts();
                      setStep('identify');
                    }}
                    className="font-semibold text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                  >
                    Use a different account
                  </button>
                </div>
              </form>
            )}

            {/* FIRST-TIME GOOGLE / VERIFIED DESIGNATION ONBOARDING */}
            {step === 'onboarding' && onboardingData && (
              <form onSubmit={handleCompleteOnboarding} className="space-y-4 text-xs">
                <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-700">
                  Verified Google account:{' '}
                  <span className="font-mono font-medium text-slate-900">
                    {onboardingData.email}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Full official name
                    </label>
                    <input
                      type="text"
                      value={regFullName}
                      onChange={(e) => setRegFullName(e.target.value)}
                      className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">Username</label>
                    <input
                      type="text"
                      value={regUsername}
                      onChange={(e) => setRegUsername(e.target.value)}
                      className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg font-mono"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Official designation
                  </label>
                  <select
                    value={regRoleCode}
                    onChange={(e) => setRegRoleCode(e.target.value)}
                    className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                    required
                  >
                    {designations.map((d) => (
                      <option key={d.roleCode} value={d.roleCode}>
                        {d.designation}
                      </option>
                    ))}
                  </select>
                </div>

                {selectedDesignation && (
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1">
                    <div className="font-semibold text-[#0B1F3A]">
                      Duties · {selectedDesignation.designation}
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {selectedDesignation.dutiesSummary}
                    </p>
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1.5">
                    Department / Office
                  </label>
                  <input
                    type="text"
                    value={regDepartment}
                    onChange={(e) => setRegDepartment(e.target.value)}
                    placeholder="e.g. Kirinyaga East Education Office"
                    className="w-full h-11 px-3.5 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                {regRoleCode === 'ZONAL_OFFICER' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Assigned pilot zone
                    </label>
                    <select
                      value={regZone}
                      onChange={(e) => setRegZone(e.target.value)}
                      className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {zones.map((z) => (
                        <option key={z} value={z}>
                          {z} Zone
                        </option>
                      ))}
                    </select>
                  </div>
                ) : regRoleCode === 'SCHOOL_USER' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Assigned institution
                    </label>
                    <select
                      value={regInstitutionId}
                      onChange={(e) => setRegInstitutionId(e.target.value)}
                      className="w-full h-11 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      {institutions.map((inst) => (
                        <option key={inst.id} value={inst.id}>
                          {inst.name} ({inst.zone})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Assigned jurisdiction
                    </label>
                    <input
                      type="text"
                      readOnly
                      value={
                        regRoleCode === 'COUNTY_OFFICER'
                          ? 'Kirinyaga County'
                          : regRoleCode === 'SUB_COUNTY_OFFICER'
                          ? 'Kirinyaga East Sub-County'
                          : 'National Pilot Scope'
                      }
                      className="w-full h-11 px-3.5 text-sm border border-slate-200 rounded-lg bg-slate-50 text-slate-600"
                    />
                  </div>
                )}

                <div className="flex gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={async () => {
                      await firebaseSignOut();
                      setOnboardingData(null);
                      clearAlerts();
                      setStep('identify');
                    }}
                    className="h-12 px-4 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 h-12 px-4 bg-[#0B1F3A] hover:bg-[#13315C] disabled:opacity-60 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>{loading ? 'Provisioning...' : 'Enter NERIS Workspace'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </main>

      {/* Frosted Sapphire Bottom Institutional Footer */}
      <footer className="relative z-10 bg-[#061834]/65 backdrop-blur-md border-t border-white/15 px-6 py-3 text-xs text-slate-300 flex flex-wrap items-center justify-between gap-2">
        <span>NERIS | National Education Resource, Reporting and Intelligence System</span>
        <span>
          Draft stakeholder prototype · Does not connect to KEMIS, NEMIS, or KNEC
        </span>
      </footer>
    </div>
  );
}
