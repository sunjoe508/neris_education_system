import React, { useState } from 'react';
import { LoginView } from './components/LoginView';
import { LayoutShell } from './components/LayoutShell';
import { OverviewDashboard } from './modules/OverviewDashboard';
import { InstitutionsView } from './modules/InstitutionsView';
import { RepositoryView } from './modules/RepositoryView';
import { DataRequestsView } from './modules/DataRequestsView';
import { DataReuseEngineView } from './modules/DataReuseEngineView';
import { FormBuilderView } from './modules/FormBuilderView';
import { SchoolPortalView } from './modules/SchoolPortalView';
import { ExcelIntegrationView } from './modules/ExcelIntegrationView';
import { AnalyticsView } from './modules/AnalyticsView';
import { DocumentGenerationView } from './modules/DocumentGenerationView';
import { ApprovalsView } from './modules/ApprovalsView';
import {
  AuditTrailView,
  NotificationsView,
  SystemSettingsView,
  UserManagementView,
} from './modules/GovernanceViews';
import { SecurityDashboardView } from './modules/SecurityDashboardView';
import type { AuthUser, ModuleKey } from './types/neris';

class NerisErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-100 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-rose-200 rounded-lg p-6 space-y-3 text-xs">
            <h1 className="font-display text-base font-semibold text-[#0B1F3A]">
              NERIS Session Interrupted
            </h1>
            <p className="text-slate-600">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-[#0B1F3A] text-white rounded font-medium"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [launchNewRequestWizard, setLaunchNewRequestWizard] = useState(false);

  if (!user) {
    return (
      <NerisErrorBoundary>
        <LoginView
          onAuthenticated={(authedUser) => {
            setUser(authedUser);
            setActiveModule('dashboard');
          }}
        />
      </NerisErrorBoundary>
    );
  }

  function handleStartNewRequest() {
    setLaunchNewRequestWizard(true);
    setActiveModule('requests');
  }

  return (
    <NerisErrorBoundary>
      <LayoutShell
        user={user}
        activeModule={activeModule}
        onSelectModule={setActiveModule}
        onLogout={() => {
          setUser(null);
          setActiveModule('dashboard');
        }}
      >
        {activeModule === 'dashboard' && (
          <OverviewDashboard
            user={user}
            onNavigate={setActiveModule}
            onStartNewRequest={handleStartNewRequest}
          />
        )}
        {activeModule === 'institutions' && (
          <InstitutionsView user={user} onNavigate={setActiveModule} />
        )}
        {activeModule === 'repository' && <RepositoryView user={user} />}
        {activeModule === 'requests' && (
          <DataRequestsView
            user={user}
            openCreateInitially={launchNewRequestWizard}
            onConsumedInitialCreate={() => setLaunchNewRequestWizard(false)}
          />
        )}
        {activeModule === 'reuse_engine' && <DataReuseEngineView user={user} />}
        {activeModule === 'form_builder' && <FormBuilderView user={user} />}
        {activeModule === 'school_portal' && <SchoolPortalView user={user} />}
        {activeModule === 'excel' && <ExcelIntegrationView user={user} />}
        {activeModule === 'analytics' && <AnalyticsView />}
        {activeModule === 'documents' && <DocumentGenerationView />}
        {activeModule === 'approvals' && <ApprovalsView user={user} />}
        {activeModule === 'notifications' && <NotificationsView onNavigate={setActiveModule} />}
        {activeModule === 'audit' && <AuditTrailView />}
        {activeModule === 'security_center' && <SecurityDashboardView user={user} />}
        {activeModule === 'users' && <UserManagementView />}
        {activeModule === 'settings' && <SystemSettingsView />}
      </LayoutShell>
    </NerisErrorBoundary>
  );
}
