import React from 'react';
import { api } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { Button, EmptyState, ErrorState, Loading, PageHeader, formatDate, roleName } from '../components/UI';

const activityLabels = {
  'auth.login': 'Signed in', 'auth.logout': 'Signed out', 'auth.login_failed': 'Failed sign-in attempt',
  'record.created': 'Record created', 'record.updated': 'Record updated', 'record.correction_requested': 'Correction requested',
  'record.deletion_requested': 'Deletion requested', 'user.created': 'User created', 'user.updated': 'User updated',
};

export default function Dashboard({ user, navigate }) {
  const { data, loading, error, reload } = useAsync(() => api('/dashboard/summary'), []);
  if (loading) return <Loading label="Preparing your dashboard…" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const counts = data?.counts || {};
  const distribution = data?.villageDistribution || [];
  const max = Math.max(...distribution.map((item) => item.count), 1);
  const cards = [
    { label: 'Districts', value: counts.districts || 0, icon: 'geography', tone: 'violet' },
    { label: 'Blocks', value: counts.blocks || 0, icon: 'home', tone: 'blue' },
    { label: 'Panchayats', value: counts.panchayats || 0, icon: 'records', tone: 'amber' },
    { label: 'Villages', value: counts.villages || 0, icon: 'geography', tone: 'green' },
  ];

  return (
    <div className="dashboard-page">
      <PageHeader eyebrow="Overview" title={`Good to see you, ${user.name.split(' ')[0]}`} description={`Here’s what’s happening across your authorized geographical area. You’re signed in as ${roleName(user.role)}.`} actions={<div className="header-actions"><Button variant="secondary" icon="geography" onClick={() => navigate('geography')}>Manage geography</Button><Button icon="plus" onClick={() => navigate('records')}>Add a record</Button></div>} />
      <section className="summary-grid" aria-label="Geography summary">
        {cards.map((card) => <article className="summary-card" key={card.label}><div className={`summary-icon summary-${card.tone}`}><Icon name={card.icon} size={22} /></div><div><span>{card.label}</span><strong>{card.value}</strong><small>Active in your scope</small></div></article>)}
      </section>
      <section className="insight-grid">
        <article className="panel records-overview-panel">
          <div className="panel-heading"><div><h2>Records overview</h2><p>Authorized administrative records in your scope</p></div><button className="text-button" onClick={() => navigate('records')}>View records <Icon name="arrow" size={15} /></button></div>
          <div className="record-overview-content">
            <div className="big-number"><strong>{counts.records || 0}</strong><span>total records</span></div>
            <div className="overview-stat"><span className="stat-dot stat-green" /><div><strong>{counts.records ? Math.round(((counts.records - (counts.reviewRecords || 0)) / counts.records) * 100) : 0}%</strong><small>Active records</small></div></div>
            <div className="overview-stat"><span className="stat-dot stat-amber" /><div><strong>{counts.reviewRecords || 0}</strong><small>Need review</small></div></div>
          </div>
          <div className="request-strip"><div><Icon name="clock" size={18} /><span>Pending correction requests</span><strong>{counts.pendingCorrections || 0}</strong></div><div><Icon name="alert" size={18} /><span>Pending deletion requests</span><strong>{counts.pendingDeletions || 0}</strong></div></div>
        </article>
        <article className="panel distribution-panel">
          <div className="panel-heading"><div><h2>Village distribution</h2><p>Records by village</p></div><span className="panel-chip">Live data</span></div>
          {distribution.length ? <div className="bar-chart">{distribution.map((item) => <div className="bar-row" key={item.id}><div className="bar-label"><span>{item.name}</span><small>{item.panchayatName}</small></div><div className="bar-track"><span style={{ width: `${Math.max((item.count / max) * 100, item.count ? 8 : 0)}%` }} /></div><strong>{item.count}</strong></div>)}</div> : <EmptyState icon="geography" title="No villages in scope" description="Add geography to see distribution here." />}
        </article>
      </section>
      <section className="panel activity-panel">
        <div className="panel-heading"><div><h2>Recent activity</h2><p>Latest authorized actions and security events</p></div>{user.role === 'super_admin' && <Button variant="ghost" onClick={() => navigate('audit')}>View audit logs <Icon name="arrow" size={15} /></Button>}</div>
        {data?.recentActivities?.length ? <div className="activity-list">{data.recentActivities.map((activity) => <div className="activity-item" key={activity.id}><span className="activity-icon"><Icon name={activity.action.startsWith('auth') ? 'shield' : 'records'} size={17} /></span><div><strong>{activityLabels[activity.action] || activity.action.replaceAll('.', ' · ')}</strong><p>{activity.entityId ? `Reference: ${activity.entityId.length > 24 ? `${activity.entityId.slice(0, 24)}…` : activity.entityId}` : 'Account security event'}</p></div><div className="activity-meta"><span>{activity.userName}</span><small>{formatDate(activity.createdAt)}</small></div></div>)}</div> : <EmptyState icon="clock" title="No activity yet" description="Actions will appear here as your team uses the workspace." />}
      </section>
      <div className="dashboard-footnote"><Icon name="shield" size={16} /> Dashboard figures are aggregate and limited to your assigned geographical access.</div>
    </div>
  );
}
