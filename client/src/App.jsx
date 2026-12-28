import React, { useEffect, useState } from 'react';
import { api } from './api';
import Icon, { LogoMark } from './components/Icons';
import PwaControls from './components/PwaControls';
import { IconButton, Loading, Toast, roleName } from './components/UI';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Geography from './pages/Geography';
import Records from './pages/Records';
import Reports from './pages/Reports';
import PuriPanchayats from './pages/PuriPanchayats';
import VotingBooths from './pages/VotingBooths';
import { Users, AuditLogs, Notifications } from './pages/AdminPages';

const navigation = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'geography', label: 'Geography', icon: 'geography' },
  { id: 'puri', label: 'Puri Panchayats & Villages', icon: 'geography' },
  { id: 'booths', label: 'Voting booths', icon: 'home' },
  { id: 'records', label: 'Records', icon: 'records', roles: ['super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator', 'data_operator'] },
  { id: 'reports', label: 'Reports & analytics', icon: 'reports' },
  { id: 'users', label: 'User management', icon: 'users', roles: ['super_admin', 'block_admin'] },
  { id: 'audit', label: 'Audit logs', icon: 'audit', roles: ['super_admin'] },
  { id: 'notifications', label: 'Notifications', icon: 'bell' },
];

const titles = {
  dashboard: 'Dashboard', geography: 'Geography management', puri: 'Puri Panchayats & Villages', booths: 'Voting booths', records: 'Administrative records',
  reports: 'Reports & analytics', users: 'User management', audit: 'Audit logs', notifications: 'Notifications',
};

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [page, setPage] = useState('dashboard');
  const [toast, setToast] = useState(null);

  useEffect(() => {
    api('/auth/me').then((data) => setUser(data.user)).catch(() => setUser(null)).finally(() => setCheckingAuth(false));
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function notify(message, type = 'success') {
    setToast({ message, type });
  }

  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }); } catch { /* The local session is cleared even if the network is unavailable. */ }
    setUser(null);
    setPage('dashboard');
  }

  if (checkingAuth) return <div className="app-loading"><LogoMark /><Loading label="Opening your workspace…" /></div>;
  if (!user) return <><Login onLogin={setUser} /><Toast toast={toast} onClose={() => setToast(null)} /></>;

  const visibleNavigation = navigation.filter((item) => !item.roles || item.roles.includes(user.role));
  const CurrentPage = {
    dashboard: Dashboard, geography: Geography, puri: PuriPanchayats, booths: VotingBooths, records: Records, reports: Reports,
    users: Users, audit: AuditLogs, notifications: Notifications,
  }[page] || Dashboard;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand sidebar-brand"><LogoMark /><div><strong>AMA Voter</strong><span>Village administration</span></div></div>
        <div className="sidebar-section-label">Workspace</div>
        <nav className="sidebar-nav" aria-label="Main navigation">
          {visibleNavigation.map((item) => <button key={item.id} className={page === item.id ? 'active' : ''} onClick={() => setPage(item.id)}><Icon name={item.icon} size={20} /><span>{item.label}</span>{item.id === 'notifications' && <span className="nav-dot" />}</button>)}
        </nav>
        <div className="sidebar-privacy"><Icon name="shield" size={18} /><p><strong>Privacy matters</strong><span>Only authorized, aggregate information is shared.</span></p></div>
        <div className="sidebar-user"><span className="avatar">{user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span><div><strong>{user.name}</strong><small>{roleName(user.role)}</small></div><IconButton icon="logout" label="Log out" onClick={logout} /></div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="topbar-title"><span className="topbar-dot" />{titles[page]}</div>
          <div className="topbar-actions">
            <PwaControls />
            <span className="secure-label"><Icon name="shield" size={15} /> Secure session</span>
            <IconButton icon="bell" label="Notifications" className="notification-button" onClick={() => setPage('notifications')} />
            <IconButton icon="logout" label="Log out" onClick={logout} />
            <span className="topbar-avatar avatar">{user.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
          </div>
        </header>
        <main className="content"><CurrentPage user={user} notify={notify} navigate={setPage} /></main>
      </div>
      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  );
}
