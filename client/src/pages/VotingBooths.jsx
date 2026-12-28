import React, { useState } from 'react';
import { api, queryString } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { Button, EmptyState, ErrorState, Field, IconButton, Loading, Modal, PageHeader, Pagination, StatusBadge, formatDate } from '../components/UI';

function BoothForm({ booth, villages, leaders, onClose, onSaved, notify }) {
  const [form, setForm] = useState(booth ? { name: booth.name, code: booth.code, villageId: booth.villageId, leaderId: booth.leader.id, active: booth.active } : { name: '', code: '', villageId: '', leaderId: '', active: true });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      await api(booth ? `/voting-booths/${booth.id}` : '/voting-booths', { method: booth ? 'PUT' : 'POST', body: JSON.stringify(form) });
      notify(`Voting booth ${booth ? 'updated' : 'created'} with a Leader assigned`);
      onSaved();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  return <Modal title={booth ? `Edit ${booth.code}` : 'Add voting booth'} description="Every voting booth must have an active Leader." onClose={onClose} wide><form onSubmit={submit} className="modal-form stack-form"><div className="form-grid-two"><Field label="Booth name" required htmlFor="booth-name"><input id="booth-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Village A Voting Booth" required autoFocus /></Field><Field label="Booth code" hint="Leave blank to generate a code."><input id="booth-code" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} placeholder="VB-A-01" /></Field></div><Field label="Village" required htmlFor="booth-village"><select id="booth-village" value={form.villageId} onChange={(event) => setForm({ ...form, villageId: event.target.value })} required><option value="">Select a village</option>{villages.map((village) => <option key={village.id} value={village.id}>{village.name} · {village.panchayatName} · {village.blockName}</option>)}</select></Field><Field label="Assigned Leader" required htmlFor="booth-leader"><select id="booth-leader" value={form.leaderId} onChange={(event) => setForm({ ...form, leaderId: event.target.value })} required><option value="">Select an active Leader</option>{leaders.map((leader) => <option key={leader.id} value={leader.id}>{leader.name} · {leader.email}</option>)}</select></Field><label className="checkbox-label toggle-label"><input type="checkbox" checked={Boolean(form.active)} onChange={(event) => setForm({ ...form, active: event.target.checked })} /><span>Active voting booth</span></label>{error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}<div className="modal-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : booth ? 'Save changes' : 'Create booth'}</Button></div></form></Modal>;
}

export default function VotingBooths({ user, notify }) {
  const [filters, setFilters] = useState({ search: '', villageId: '', leaderId: '' });
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState(null);
  const booths = useAsync(() => api(`/voting-booths${queryString({ ...filters, page, limit: 10 })}`), [filters, page]);
  const geo = useAsync(async () => {
    const [villages, panchayats, blocks, districts] = await Promise.all(['villages', 'panchayats', 'blocks', 'districts'].map((level) => api(`/${level}?limit=100`)));
    return { villages: villages.items, panchayats: panchayats.items, blocks: blocks.items, districts: districts.items };
  }, []);
  const leaders = useAsync(() => user.role === 'super_admin' ? api('/leaders') : Promise.resolve({ items: [] }), [user.role]);
  const canManage = user.role === 'super_admin';
  const items = booths.data?.items || [];
  const villages = geo.data?.villages || [];
  const leaderItems = leaders.data?.items || [];

  function updateFilter(key, value) { setFilters((current) => ({ ...current, [key]: value })); setPage(1); }
  function close() { setModal(null); setSelected(null); }
  async function saved() { close(); await booths.reload(); }
  function openEdit(booth) { setSelected(booth); setModal('edit'); }

  return <div>
    <PageHeader eyebrow="Booth coordination" title="Voting booths" description="Manage polling-area voting booths and the Leader assigned to each one." actions={canManage && <Button icon="plus" onClick={() => setModal('create')}>Add voting booth</Button>} />
    <div className="leader-explainer"><span><Icon name="shield" size={20} /></span><div><strong>Every booth has a Leader</strong><p>Leader assignment is mandatory. Only active Leader accounts can be assigned, and each assignment is audit logged.</p></div></div>
    <section className="panel filter-panel"><div className="booth-filters"><div className="search-input"><Icon name="search" size={18} /><input value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Search booth, village or Leader…" aria-label="Search voting booths" /></div><select value={filters.villageId} onChange={(event) => updateFilter('villageId', event.target.value)} aria-label="Filter booths by village"><option value="">All villages</option>{villages.map((village) => <option key={village.id} value={village.id}>{village.name} · {village.panchayatName}</option>)}</select><select value={filters.leaderId} onChange={(event) => updateFilter('leaderId', event.target.value)} aria-label="Filter booths by Leader"><option value="">All Leaders</option>{leaderItems.map((leader) => <option key={leader.id} value={leader.id}>{leader.name}</option>)}</select>{(filters.search || filters.villageId || filters.leaderId) && <Button variant="ghost" onClick={() => setFilters({ search: '', villageId: '', leaderId: '' })}>Reset</Button>}</div></section>
    <section className="panel table-panel"><div className="table-caption"><strong>Booth register</strong><span>{booths.data?.pagination?.total || 0} voting booths</span></div>{booths.loading ? <Loading label="Loading voting booths…" /> : booths.error ? <ErrorState message={booths.error} onRetry={booths.reload} /> : items.length ? <><div className="table-scroll"><table><thead><tr><th>Booth</th><th>Village / Panchayat</th><th>Assigned Leader</th><th>Status</th><th>Updated</th>{canManage && <th className="align-right">Actions</th>}</tr></thead><tbody>{items.map((booth) => <tr key={booth.id}><td><div className="record-name-cell"><strong>{booth.code}</strong><span>{booth.name}</span></div></td><td><strong className="table-primary">{booth.villageName}</strong><small className="table-secondary">{booth.panchayatName} · {booth.blockName}</small></td><td><div className="leader-cell"><span className="avatar avatar-small">{booth.leader.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span><div><strong>{booth.leader.name}</strong><small className="table-secondary">{booth.leader.email}</small></div><span className="leader-chip">Leader</span></div></td><td><StatusBadge status={booth.active ? 'ACTIVE' : 'INACTIVE'} /></td><td className="muted">{formatDate(booth.updatedAt)}</td>{canManage && <td className="align-right"><IconButton icon="edit" label={`Edit ${booth.code}`} onClick={() => openEdit(booth)} /></td>}</tr>)}</tbody></table></div><Pagination pagination={booths.data.pagination} onPage={setPage} /></> : <EmptyState icon="home" title="No voting booths found" description="Add a voting booth and assign its Leader to get started." action={canManage && <Button icon="plus" onClick={() => setModal('create')}>Add voting booth</Button>} />}</section>
    <div className="inline-note"><Icon name="shield" size={16} /> Booth lists are limited to your authorised geographical scope.</div>
    {modal === 'create' && <BoothForm villages={villages} leaders={leaderItems} onClose={close} onSaved={saved} notify={notify} />}
    {modal === 'edit' && selected && <BoothForm booth={selected} villages={villages} leaders={leaderItems} onClose={close} onSaved={saved} notify={notify} />}
  </div>;
}
