import React, { useState } from 'react';
import { api, downloadCsv, queryString } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { Button, EmptyState, ErrorState, Field, IconButton, Loading, Modal, PageHeader, Pagination, StatusBadge, formatDate, roleName } from '../components/UI';

const roleOptions = ['super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator', 'data_operator', 'leader'];

function UserForm({ user, blocks, onClose, onSaved, notify }) {
  const [form, setForm] = useState(user ? { name: user.name, email: user.email, mobile: user.mobile || '', role: user.role, scopeBlock: user.scope?.blockId || '' } : { name: '', email: '', mobile: '', role: 'block_admin', password: '', scopeBlock: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setSaving(true); setError('');
    const payload = { name: form.name, email: form.email, mobile: form.mobile, role: form.role, scope: form.role === 'super_admin' ? {} : (form.scopeBlock ? { blockId: form.scopeBlock } : {}) };
    if (!user) payload.password = form.password;
    try {
      await api(user ? `/users/${user.id}` : '/users', { method: user ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      notify(`User ${user ? 'updated' : 'created'} successfully`); onSaved();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  return <Modal title={user ? 'Edit user' : 'Create user'} description="Assign a role and, where applicable, a geographical scope." onClose={onClose} wide><form onSubmit={submit} className="modal-form stack-form"><div className="form-grid-two"><Field label="Full name" required htmlFor="user-name"><input id="user-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required autoFocus /></Field><Field label="Email" required htmlFor="user-email"><input id="user-email" type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} required /></Field></div><div className="form-grid-two"><Field label="Mobile" htmlFor="user-mobile"><input id="user-mobile" value={form.mobile} onChange={(event) => setForm({ ...form, mobile: event.target.value })} placeholder="10-digit mobile number" /></Field><Field label="Role" required htmlFor="user-role"><select id="user-role" value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })}>{roleOptions.map((role) => <option key={role} value={role}>{roleName(role)}</option>)}</select></Field></div>{!user && <Field label="Temporary password" required htmlFor="user-password" hint="At least 8 characters with a letter and a number."><input id="user-password" type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} required /></Field>}{form.role !== 'super_admin' && <Field label="Assigned block" hint="The MVP scope selector assigns block-level access."><select value={form.scopeBlock} onChange={(event) => setForm({ ...form, scopeBlock: event.target.value })}><option value="">No block scope</option>{blocks.map((block) => <option key={block.id} value={block.id}>{block.name} · {block.districtName}</option>)}</select></Field>}{error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}<div className="modal-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : user ? 'Save changes' : 'Create user'}</Button></div></form></Modal>;
}

export function Users({ user: currentUser, notify }) {
  const users = useAsync(() => api('/users?limit=100'), []);
  const blocks = useAsync(() => api('/blocks?limit=100'), []);
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState(null);
  const canManage = currentUser.role === 'super_admin';
  const items = users.data?.items || [];
  function close() { setModal(null); setSelected(null); }
  async function reload() { close(); await users.reload(); }
  async function changeStatus(item) {
    const status = item.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    try { await api(`/users/${item.id}/status`, { method: 'PATCH', body: JSON.stringify({ status }) }); notify(`Account ${status === 'ACTIVE' ? 'activated' : 'suspended'}`); await users.reload(); } catch (err) { notify(err.message, 'error'); }
  }
  async function deactivate(item) {
    if (!window.confirm(`Deactivate ${item.name}? Their sessions will be revoked.`)) return;
    try { await api(`/users/${item.id}`, { method: 'DELETE' }); notify('User deactivated'); await users.reload(); } catch (err) { notify(err.message, 'error'); }
  }
  return <div><PageHeader eyebrow="Access control" title="User management" description="Manage authorized users, roles and account status." actions={canManage && <Button icon="plus" onClick={() => setModal('create')}>Create user</Button>} />{users.loading ? <Loading label="Loading users…" /> : users.error ? <ErrorState message={users.error} onRetry={users.reload} /> : <section className="panel table-panel"><div className="table-caption"><strong>Team accounts</strong><span>{items.length} users</span></div>{items.length ? <div className="table-scroll"><table><thead><tr><th>User</th><th>Role</th><th>Geographical scope</th><th>Status</th><th>Created</th>{canManage && <th className="align-right">Actions</th>}</tr></thead><tbody>{items.map((item) => <tr key={item.id}><td><div className="user-cell"><span className="avatar avatar-small">{item.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span><div><strong>{item.name}</strong><small>{item.email}</small></div></div></td><td><span className="role-chip">{roleName(item.role)}</span></td><td>{item.scope?.blockId ? blocks.data?.items.find((block) => block.id === item.scope.blockId)?.name || item.scope.blockId : item.scope?.districtId ? `District: ${item.scope.districtId}` : <span className="muted">All areas</span>}</td><td><StatusBadge status={item.status} /></td><td className="muted">{formatDate(item.createdAt)}</td>{canManage && <td className="align-right"><div className="row-actions"><IconButton icon="edit" label={`Edit ${item.name}`} onClick={() => { setSelected(item); setModal('edit'); }} /><Button variant="ghost" onClick={() => changeStatus(item)}>{item.status === 'ACTIVE' ? 'Suspend' : 'Activate'}</Button>{item.id !== currentUser.id && <IconButton icon="close" label={`Deactivate ${item.name}`} onClick={() => deactivate(item)} />}</div></td>}</tr>)}</tbody></table></div> : <EmptyState icon="users" title="No users found" description="Create a user to grant workspace access." />}</section>}{modal && <UserForm user={selected} blocks={blocks.data?.items || []} onClose={close} onSaved={reload} notify={notify} />}</div>;
}

export function AuditLogs({ notify }) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const logs = useAsync(() => api(`/audit-logs${queryString({ search, page, limit: 15 })}`), [search, page]);
  const items = logs.data?.items || [];
  async function exportLogs() {
    try { await downloadCsv(`/audit-logs${queryString({ search })}`, 'audit-logs.csv'); notify('Audit log exported'); } catch (err) { notify(err.message, 'error'); }
  }
  return <div><PageHeader eyebrow="Accountability" title="Audit logs" description="A restricted, chronological trail of important actions and security events." actions={<Button variant="secondary" icon="download" onClick={exportLogs}>Export CSV</Button>} /><section className="panel filter-panel"><div className="search-input"><Icon name="search" size={18} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search action, entity or reference…" aria-label="Search audit logs" /></div></section><section className="panel table-panel"><div className="table-caption"><strong>Activity trail</strong><span>{logs.data?.pagination?.total || 0} events</span></div>{logs.loading ? <Loading label="Loading audit trail…" /> : logs.error ? <ErrorState message={logs.error} onRetry={logs.reload} /> : items.length ? <><div className="table-scroll"><table><thead><tr><th>Timestamp</th><th>User</th><th>Action</th><th>Entity</th><th>Details</th></tr></thead><tbody>{items.map((log) => <tr key={log.id}><td className="muted">{formatDate(log.createdAt)}</td><td><strong className="table-primary">{log.userName}</strong><small className="table-secondary">{log.userEmail}</small></td><td><code>{log.action}</code></td><td>{log.entityType}<small className="table-secondary">{log.entityId}</small></td><td><code className="details-code">{JSON.stringify(log.details)}</code></td></tr>)}</tbody></table></div><Pagination pagination={logs.data.pagination} onPage={setPage} /></> : <EmptyState icon="audit" title="No audit events" description="Authorized actions will be recorded here." />}</section></div>;
}

export function Notifications({ notify }) {
  const notifications = useAsync(() => api('/notifications?limit=100'), []);
  const items = notifications.data?.items || [];
  async function markRead(item) {
    if (item.readAt) return;
    try { await api(`/notifications/${item.id}/read`, { method: 'PATCH' }); await notifications.reload(); } catch (err) { notify(err.message, 'error'); }
  }
  async function markAll() {
    try { await api('/notifications/read-all', { method: 'POST' }); notify('All notifications marked as read'); await notifications.reload(); } catch (err) { notify(err.message, 'error'); }
  }
  return <div><PageHeader eyebrow="Stay informed" title="Notifications" description="Record, request and account activity relevant to your account." actions={items.some((item) => !item.readAt) && <Button variant="secondary" icon="check" onClick={markAll}>Mark all read</Button>} />{notifications.loading ? <Loading label="Loading notifications…" /> : notifications.error ? <ErrorState message={notifications.error} onRetry={notifications.reload} /> : <section className="panel notification-panel">{items.length ? <div className="notification-list">{items.map((item) => <button key={item.id} className={`notification-item ${!item.readAt ? 'unread' : ''}`} onClick={() => markRead(item)}><span className="notification-icon"><Icon name="bell" size={19} /></span><div><div className="notification-title"><strong>{item.title}</strong>{!item.readAt && <span className="unread-dot" />}</div><p>{item.message}</p><small>{formatDate(item.createdAt)}</small></div>{!item.readAt && <span className="mark-read-label">Mark read</span>}</button>)}</div> : <EmptyState icon="bell" title="You’re all caught up" description="New administrative activity will appear here." />}</section>}</div>;
}
