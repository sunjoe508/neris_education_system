import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  Database,
  FilePlus2,
  Cpu,
  ClipboardEdit,
  GraduationCap,
  FileSpreadsheet,
  BarChart3,
  FileOutput,
  CheckSquare,
  Bell,
  ShieldAlert,
  Users,
  Settings,
  Search,
  LogOut,
  Menu,
  X,
  ChevronDown,
  KeyRound,
  ShieldCheck,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { auth, firebaseSendPasswordReset, firebaseSignOut } from '../lib/firebase';
import { NerisLogo } from './NerisLogo';
import type { AuthUser, ModuleKey, NotificationItem } from '../types/neris';

export interface NavItemDef {
  key: ModuleKey;
  label: string;
  requiredPerm: string;
  icon: React.ReactNode;
}

export const NAV_ITEMS: NavItemDef[] = [
  { key: 'dashboard', label: 'Overview Dashboard', requiredPerm: 'dashboard.view', icon: <LayoutDashboard className="w-4 h-4" /> },
  { key: 'institutions', label: 'Institution Management', requiredPerm: 'institutions.view', icon: <Building2 className="w-4 h-4" /> },
  { key: 'repository', label: 'Central Data Repository', requiredPerm: 'repository.view', icon: <Database className="w-4 h-4" /> },
  { key: 'requests', label: 'Data Requests', requiredPerm: 'requests.view', icon: <FilePlus2 className="w-4 h-4" /> },
  { key: 'reuse_engine', label: 'Data Reuse Engine', requiredPerm: 'reuse.run', icon: <Cpu className="w-4 h-4" /> },
  { key: 'form_builder', label: 'Form Builder', requiredPerm: 'forms.view', icon: <ClipboardEdit className="w-4 h-4" /> },
  { key: 'school_portal', label: 'School Submission Portal', requiredPerm: 'portal.submit', icon: <GraduationCap className="w-4 h-4" /> },
  { key: 'excel', label: 'Excel Integration', requiredPerm: 'excel.use', icon: <FileSpreadsheet className="w-4 h-4" /> },
  { key: 'analytics', label: 'Reports & Analytics', requiredPerm: 'analytics.view', icon: <BarChart3 className="w-4 h-4" /> },
  { key: 'documents', label: 'Document Generation', requiredPerm: 'documents.generate', icon: <FileOutput className="w-4 h-4" /> },
  { key: 'approvals', label: 'Approvals & Workflows', requiredPerm: 'approvals.view', icon: <CheckSquare className="w-4 h-4" /> },
  { key: 'notifications', label: 'Notifications', requiredPerm: 'notifications.view', icon: <Bell className="w-4 h-4" /> },
  { key: 'audit', label: 'Audit & Accountability', requiredPerm: 'audit.view', icon: <ShieldAlert className="w-4 h-4" /> },
  { key: 'security_center', label: 'Security & Health', requiredPerm: 'audit.view', icon: <ShieldCheck className="w-4 h-4" /> },
  { key: 'users', label: 'User Management', requiredPerm: 'users.manage', icon: <Users className="w-4 h-4" /> },
  { key: 'settings', label: 'System Settings', requiredPerm: 'settings.manage', icon: <Settings className="w-4 h-4" /> },
];

interface LayoutShellProps {
  user: AuthUser;
  activeModule: ModuleKey;
  onSelectModule: (mod: ModuleKey) => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export function LayoutShell({
  user,
  activeModule,
  onSelectModule,
  onLogout,
  children,
}: LayoutShellProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{
    institutions: Array<{ id: string; code: string; name: string; zone: string }>;
    datasets: Array<{ id: string; code: string; name: string; domain: string }>;
    requests: Array<{ id: string; reference_code: string; title: string }>;
    forms: Array<{ id: string; code: string; title: string }>;
  } | null>(null);

  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currPwd, setCurrPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [pwdFeedback, setPwdFeedback] = useState<string | null>(null);

  const [mfaModalOpen, setMfaModalOpen] = useState(false);
  const [mfaEnabled, setMfaEnabled] = useState(Boolean(user.mfaEnabled));
  const [mfaSetupPayload, setMfaSetupPayload] = useState<{
    secret: string;
    otpauthUri: string;
    setupToken: string;
  } | null>(null);
  const [mfaVerifyCode, setMfaVerifyCode] = useState('');
  const [mfaDisableCode, setMfaDisableCode] = useState('');
  const [mfaRecoveryCodes, setMfaRecoveryCodes] = useState<string[] | null>(null);
  const [mfaFeedback, setMfaFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const permittedNav = NAV_ITEMS.filter((item) => user.permissions.includes(item.requiredPerm));
  const activeNav = NAV_ITEMS.find((n) => n.key === activeModule);

  useEffect(() => {
    apiFetch<{ notifications: NotificationItem[] }>('/api/notifications')
      .then((res) => setNotifications(res.notifications))
      .catch(() => {});
  }, [activeModule]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(() => {
      apiFetch<typeof searchResults>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((res) => setSearchResults(res))
        .catch(() => {});
    }, 200);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    try {
      await firebaseSignOut();
    } catch {
      // ignore
    }
    setAuthToken(null);
    onLogout();
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwdFeedback(null);
    if (auth.currentUser) {
      try {
        await firebaseSendPasswordReset(user.email);
        setPwdFeedback(`Password reset email sent to ${user.email}. Follow the link in your inbox to set a new password.`);
      } catch (err) {
        setPwdFeedback(err instanceof Error ? err.message : 'Unable to dispatch password reset email.');
      }
      return;
    }
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: currPwd, newPassword: newPwd }),
      });
      setPwdFeedback(res.message);
      setCurrPwd('');
      setNewPwd('');
    } catch (err) {
      setPwdFeedback(err instanceof Error ? err.message : 'Failed to update password.');
    }
  }

  async function openMfaModal() {
    setProfileOpen(false);
    setMfaFeedback(null);
    setMfaRecoveryCodes(null);
    setMfaSetupPayload(null);
    setMfaVerifyCode('');
    setMfaDisableCode('');
    setMfaModalOpen(true);
    try {
      const status = await apiFetch<{ mfaEnabled: boolean }>('/api/auth/mfa/status');
      setMfaEnabled(status.mfaEnabled);
    } catch {
      // keep existing state
    }
  }

  async function handleStartMfaEnroll() {
    setMfaFeedback(null);
    try {
      const res = await apiFetch<{ secret: string; otpauthUri: string; setupToken: string }>('/api/auth/mfa/enroll', {
        method: 'POST',
      });
      setMfaSetupPayload(res);
    } catch (err) {
      setMfaFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to start MFA enrollment.' });
    }
  }

  async function handleConfirmMfaEnroll(e: React.FormEvent) {
    e.preventDefault();
    if (!mfaSetupPayload) return;
    setMfaFeedback(null);
    try {
      const res = await apiFetch<{ ok: boolean; recoveryCodes: string[] }>('/api/auth/mfa/confirm', {
        method: 'POST',
        body: JSON.stringify({ setupToken: mfaSetupPayload.setupToken, code: mfaVerifyCode }),
      });
      setMfaEnabled(true);
      setMfaSetupPayload(null);
      setMfaVerifyCode('');
      setMfaRecoveryCodes(res.recoveryCodes);
      setMfaFeedback({
        type: 'success',
        text: 'Two-factor authentication is now enabled. Store your one-time recovery codes securely below.',
      });
    } catch (err) {
      setMfaFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Invalid authenticator code.' });
    }
  }

  async function handleDisableMfa(e: React.FormEvent) {
    e.preventDefault();
    setMfaFeedback(null);
    try {
      await apiFetch('/api/auth/mfa/disable', {
        method: 'POST',
        body: JSON.stringify({ code: mfaDisableCode }),
      });
      setMfaEnabled(false);
      setMfaDisableCode('');
      setMfaFeedback({ type: 'success', text: 'Two-factor authentication disabled for this account.' });
    } catch (err) {
      setMfaFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Unable to disable MFA.' });
    }
  }

  async function markNotificationRead(id: string, mod: ModuleKey) {
    try {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // ignore
    }
    setNotifOpen(false);
    if (permittedNav.some((p) => p.key === mod)) {
      onSelectModule(mod);
    }
  }

  const scopeLabel = user.scopeInstitutionName
    ? user.scopeInstitutionName
    : user.scopeZone
    ? `${user.scopeZone} Zone`
    : user.scopeSubCounty
    ? `${user.scopeSubCounty} Sub-County`
    : user.scopeCounty
    ? user.scopeCounty
    : 'National Pilot';

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Mobile Sidebar Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Left Sidebar Navigation */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 bg-[#0B1F3A] text-slate-200 flex flex-col shrink-0 transition-transform duration-200 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <NerisLogo size="sm" variant="emblem" />
            <div>
              <div className="font-display font-bold text-base text-white leading-none">NERIS</div>
              <div className="text-[11px] text-teal-300 mt-1">Prototype v2.0</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden text-slate-400 hover:text-white p-1"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-slate-800/80 text-[11px] text-slate-400">
          <div className="text-slate-300 font-medium truncate">{user.designation || user.roleName}</div>
          <div className="truncate">Scope: {scopeLabel}</div>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-0.5">
          {permittedNav.map((item) => {
            const isActive = item.key === activeModule;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  onSelectModule(item.key);
                  setMobileOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded transition-colors text-left whitespace-nowrap ${
                  isActive
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-300 hover:bg-slate-800/80 hover:text-white'
                }`}
              >
                <span className={isActive ? 'text-white' : 'text-slate-400'}>{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-3.5 border-t border-slate-800 text-[11px] text-slate-400 space-y-1">
          <div className="text-slate-200 font-medium">Concept Creator: Joseph Mungai</div>
          <div>Synthetic pilot data · Pending approval</div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navigation Bar */}
        <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 lg:px-6 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: Mobile Trigger + Breadcrumb Navigation */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap truncate">
              <span className="font-medium text-slate-700">NERIS</span>
              <span aria-hidden="true">/</span>
              <span className="hidden sm:inline">Kirinyaga East Pilot</span>
              <span className="hidden sm:inline" aria-hidden="true">/</span>
              <span className="font-semibold text-[#0B1F3A] truncate">
                {activeNav?.label || 'Dashboard'}
              </span>
            </div>
          </div>

          {/* Zone 2: Global Search */}
          <div className="relative hidden md:block w-80">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search institutions, datasets, requests..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded focus:outline-none focus:bg-white focus:border-teal-700"
            />
            {searchResults && (
              <div className="absolute left-0 right-0 mt-1.5 bg-white border border-slate-200 rounded shadow-lg p-3 z-50 max-h-80 overflow-y-auto text-xs space-y-2.5">
                {searchResults.institutions.length === 0 &&
                searchResults.datasets.length === 0 &&
                searchResults.requests.length === 0 &&
                searchResults.forms.length === 0 ? (
                  <div className="text-slate-500">No matching scoped records found.</div>
                ) : (
                  <>
                    {searchResults.institutions.length > 0 && (
                      <div>
                        <div className="font-semibold text-slate-700 mb-1">Institutions</div>
                        {searchResults.institutions.map((i) => (
                          <button
                            key={i.id}
                            type="button"
                            onClick={() => {
                              setSearchQuery('');
                              onSelectModule('institutions');
                            }}
                            className="w-full text-left py-1 px-1.5 rounded hover:bg-slate-50 flex justify-between"
                          >
                            <span className="truncate">{i.name}</span>
                            <span className="font-mono text-slate-400 ml-2">{i.zone}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.datasets.length > 0 && (
                      <div>
                        <div className="font-semibold text-slate-700 mb-1">Repository Datasets</div>
                        {searchResults.datasets.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => {
                              setSearchQuery('');
                              onSelectModule('repository');
                            }}
                            className="w-full text-left py-1 px-1.5 rounded hover:bg-slate-50 flex justify-between"
                          >
                            <span className="truncate">{d.name}</span>
                            <span className="font-mono text-slate-400 ml-2">{d.code}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.requests.length > 0 && (
                      <div>
                        <div className="font-semibold text-slate-700 mb-1">Data Requests</div>
                        {searchResults.requests.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => {
                              setSearchQuery('');
                              onSelectModule('requests');
                            }}
                            className="w-full text-left py-1 px-1.5 rounded hover:bg-slate-50 flex justify-between"
                          >
                            <span className="truncate">{r.title}</span>
                            <span className="font-mono text-slate-400 ml-2">{r.reference_code}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Zone 3: Notification Centre + User Profile */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen(!notifOpen);
                  setProfileOpen(false);
                }}
                className="relative p-2 rounded border border-slate-200 hover:bg-slate-50 text-slate-700"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 bg-teal-700 text-white text-[10px] font-mono rounded flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-white border border-slate-200 rounded shadow-lg z-50">
                  <div className="px-3.5 py-2.5 border-b border-slate-200 flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">Notifications</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        onSelectModule('notifications');
                      }}
                      className="text-xs text-teal-700 hover:underline font-medium"
                    >
                      View all
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {notifications.length === 0 ? (
                      <div className="p-4 text-xs text-slate-500">No notifications.</div>
                    ) : (
                      notifications.slice(0, 5).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => markNotificationRead(n.id, n.relatedModule)}
                          className={`w-full text-left p-3 hover:bg-slate-50 transition-colors ${
                            !n.isRead ? 'bg-teal-50/40' : ''
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-900">
                            <span className="truncate">{n.title}</span>
                            {!n.isRead && <span className="text-[10px] text-teal-700 font-mono">NEW</span>}
                          </div>
                          <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">{n.message}</p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen(!profileOpen);
                  setNotifOpen(false);
                }}
                className="flex items-center gap-2 px-2.5 py-1.5 border border-slate-200 rounded hover:bg-slate-50 text-left"
              >
                <div className="w-6 h-6 rounded bg-[#0B1F3A] text-white text-xs font-semibold flex items-center justify-center">
                  {user.fullName.charAt(0)}
                </div>
                <div className="hidden sm:block leading-tight">
                  <div className="text-xs font-medium text-slate-900 whitespace-nowrap">{user.fullName}</div>
                  <div className="text-[10px] text-slate-500 whitespace-nowrap">{user.designation || user.roleName}</div>
                </div>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-64 bg-white border border-slate-200 rounded shadow-lg z-50 p-3 text-xs space-y-2.5">
                  <div className="border-b border-slate-100 pb-2">
                    <div className="font-semibold text-slate-900">{user.fullName}</div>
                    <div className="text-slate-500">{user.email}</div>
                    <div className="text-teal-700 font-medium mt-1">
                      {user.designation || user.roleName} · {scopeLabel}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={openMfaModal}
                    className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-slate-50 text-slate-700"
                  >
                    <span className="flex items-center gap-2">
                      <ShieldCheck className="w-3.5 h-3.5 text-teal-700" />
                      <span>Two-Factor Auth (MFA)</span>
                    </span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        mfaEnabled ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'
                      }`}
                    >
                      {mfaEnabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                  {user.roleCode !== 'AUDITOR' && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileOpen(false);
                        setPasswordModalOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-slate-50 text-slate-700"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Change Password</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded hover:bg-rose-50 text-rose-700 font-medium"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>

        {/* Institutional Footer */}
        <footer className="bg-white border-t border-slate-200 px-6 py-3 text-xs text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>
            NERIS | National Education Resource, Reporting and Intelligence System · Concept Creator &amp; Originator: Joseph Mungai
          </span>
          <span>
            Prototype pending institutional review and approval · Not officially endorsed by the Ministry of Education · Synthetic Data Only
          </span>
        </footer>
      </div>

      {/* Password Change Modal */}
      {passwordModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-semibold text-base text-slate-900">Change Account Password</h3>
              <button
                type="button"
                onClick={() => setPasswordModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleChangePassword} className="space-y-3 text-xs">
              {auth.currentUser ? (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded text-slate-700">
                  Your account authenticates through Firebase for <span className="font-mono font-medium">{user.email}</span>. Click below to send a real password reset link to your inbox.
                </div>
              ) : (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Current Password</label>
                    <input
                      type="password"
                      value={currPwd}
                      onChange={(e) => setCurrPwd(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                      required
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      New Password (min 10 chars, A-Z, a-z, 0-9)
                    </label>
                    <input
                      type="password"
                      value={newPwd}
                      onChange={(e) => setNewPwd(e.target.value)}
                      minLength={10}
                      className="w-full px-3 py-2 border border-slate-300 rounded"
                      required
                    />
                  </div>
                </>
              )}
              {pwdFeedback && <div className="text-teal-800 bg-teal-50 p-2 rounded border border-teal-200">{pwdFeedback}</div>}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="px-3 py-1.5 border border-slate-300 rounded text-slate-700"
                >
                  Close
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-[#0B1F3A] text-white rounded font-medium"
                >
                  {auth.currentUser ? 'Send Reset Link to Email' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Multi-Factor Authentication (TOTP) Modal */}
      {mfaModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-teal-700" />
                <h3 className="font-display font-semibold text-base text-slate-900">
                  Two-Factor Authentication (TOTP MFA)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMfaModalOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {mfaFeedback && (
              <div
                className={`p-3 rounded border ${
                  mfaFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {mfaFeedback.text}
              </div>
            )}

            {mfaRecoveryCodes && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded space-y-2">
                <div className="font-semibold text-slate-900">
                  Single-Use Recovery Codes (Save these now — shown once only)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                  {mfaRecoveryCodes.map((c) => (
                    <div key={c} className="bg-white border border-slate-200 px-2 py-1 rounded text-center">
                      {c}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {!mfaEnabled ? (
              !mfaSetupPayload ? (
                <div className="space-y-3">
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded text-slate-700 space-y-1">
                    <div className="font-semibold text-slate-900">Status: Not Enrolled</div>
                    <p>
                      Protect your {user.designation} session with an RFC 6238 authenticator app (Google Authenticator,
                      Microsoft Authenticator, or Authy). Strongly recommended for all privileged accounts.
                    </p>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setMfaModalOpen(false)}
                      className="px-3 py-1.5 border border-slate-300 rounded text-slate-700"
                    >
                      Close
                    </button>
                    <button
                      type="button"
                      onClick={handleStartMfaEnroll}
                      className="px-4 py-1.5 bg-[#0B1F3A] text-white rounded font-medium"
                    >
                      Generate Authenticator Key
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleConfirmMfaEnroll} className="space-y-3">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded space-y-2">
                    <div className="font-semibold text-slate-900">1. Add Secret Key to Your Authenticator App</div>
                    <div className="font-mono text-xs bg-white border border-slate-200 p-2 rounded select-all break-all">
                      {mfaSetupPayload.secret}
                    </div>
                    <div className="text-[11px] text-slate-500 break-all">
                      URI: <span className="font-mono">{mfaSetupPayload.otpauthUri}</span>
                    </div>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      2. Enter 6-Digit Verification Code to Confirm
                    </label>
                    <input
                      type="text"
                      value={mfaVerifyCode}
                      onChange={(e) => setMfaVerifyCode(e.target.value)}
                      placeholder="123456"
                      className="w-full px-3 py-2 border border-slate-300 rounded font-mono tracking-wider"
                      required
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setMfaSetupPayload(null)}
                      className="px-3 py-1.5 border border-slate-300 rounded text-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 bg-teal-700 text-white rounded font-medium"
                    >
                      Verify &amp; Enable MFA
                    </button>
                  </div>
                </form>
              )
            ) : (
              <form onSubmit={handleDisableMfa} className="space-y-3">
                <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded text-emerald-900">
                  <div className="font-semibold">Status: Active (TOTP Enrolled)</div>
                  <p className="mt-0.5">
                    Your account requires a 6-digit authenticator code or recovery code on every sign-in.
                  </p>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Enter Current 6-Digit Code to Disable MFA
                  </label>
                  <input
                    type="text"
                    value={mfaDisableCode}
                    onChange={(e) => setMfaDisableCode(e.target.value)}
                    placeholder="123456"
                    className="w-full px-3 py-2 border border-slate-300 rounded font-mono"
                    required
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setMfaModalOpen(false)}
                    className="px-3 py-1.5 border border-slate-300 rounded text-slate-700"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 border border-rose-300 text-rose-700 hover:bg-rose-50 rounded font-medium"
                  >
                    Disable MFA
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
