import React, { useMemo, useState } from 'react';
import { api } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { Button, EmptyState, ErrorState, Field, Loading, Modal, PageHeader, StatusBadge, formatDate } from '../components/UI';

const levels = [
  { id: 'states', singular: 'State', parent: null, parentKey: null },
  { id: 'districts', singular: 'District', parent: 'State', parentKey: 'stateId', source: 'states' },
  { id: 'blocks', singular: 'Block', parent: 'District', parentKey: 'districtId', source: 'districts' },
  { id: 'panchayats', singular: 'Panchayat', parent: 'Block', parentKey: 'blockId', source: 'blocks' },
  { id: 'villages', singular: 'Village', parent: 'Panchayat', parentKey: 'panchayatId', source: 'panchayats' },
];

const parentName = { states: 'stateName', districts: 'districtName', blocks: 'blockName', panchayats: 'panchayatName' };

export default function Geography({ user, notify }) {
  const geo = useAsync(async () => {
    const responses = await Promise.all(levels.map((level) => api(`/${level.id}?limit=100`)));
    return Object.fromEntries(levels.map((level, index) => [level.id, responses[index].items]));
  }, []);
  const [level, setLevel] = useState('villages');
  const [search, setSearch] = useState('');
  const [parentFilter, setParentFilter] = useState('');
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const config = levels.find((item) => item.id === level);
  const items = geo.data?.[level] || [];
  const canManage = user.role === 'super_admin';

  const filtered = useMemo(() => items.filter((item) => {
    const matchesSearch = !search || `${item.name} ${item.code}`.toLowerCase().includes(search.toLowerCase());
    const matchesParent = !parentFilter || item[config.parentKey] === parentFilter;
    return matchesSearch && matchesParent;
  }), [items, search, parentFilter, config]);

  const parentOptions = useMemo(() => {
    if (!config.source) return [];
    let options = geo.data?.[config.source] || [];
    if (level === 'blocks' && parentFilter) options = options.filter((item) => item.stateId === parentFilter);
    if (level === 'panchayats') {
      if (parentFilter) options = options.filter((item) => item.blockId === parentFilter);
    }
    if (level === 'villages') options = options.filter((item) => item.active);
    return options;
  }, [geo.data, config, level, parentFilter]);

  function openCreate() {
    setForm({ name: '', code: '', active: true, ...(config.parentKey ? { [config.parentKey]: '' } : {}) });
    setFormError(''); setModal('create');
  }

  function openEdit(item) {
    setForm({ name: item.name, code: item.code, active: item.active, ...(config.parentKey ? { [config.parentKey]: item[config.parentKey] || '' } : {}) });
    setFormError(''); setModal(`edit-${item.id}`);
  }

  async function save(event) {
    event.preventDefault();
    setSaving(true); setFormError('');
    const editing = modal.startsWith('edit-');
    const editingId = editing ? modal.replace('edit-', '') : null;
    const payload = { name: form.name, code: form.code, active: form.active };
    if (config.parentKey) payload[config.parentKey] = form[config.parentKey];
    try {
      await api(`/${level}${editing ? `/${editingId}` : ''}`, { method: editing ? 'PUT' : 'POST', body: JSON.stringify(payload) });
      notify(`${config.singular} ${editing ? 'updated' : 'created'} successfully`);
      setModal(null);
      await geo.reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function changeLevel(nextLevel) {
    setLevel(nextLevel); setSearch(''); setParentFilter(''); setModal(null);
  }

  if (geo.loading) return <Loading label="Loading geographical hierarchy…" />;
  if (geo.error) return <ErrorState message={geo.error} onRetry={geo.reload} />;

  return (
    <div>
      <PageHeader eyebrow="Master data" title="Geography management" description="Maintain the hierarchy that keeps every record organized, from State to Village." actions={canManage && <Button icon="plus" onClick={openCreate}>Add {config.singular.toLowerCase()}</Button>} />
      <div className="hierarchy-cards">{levels.map((item) => <button key={item.id} className={level === item.id ? 'active' : ''} onClick={() => changeLevel(item.id)}><span><Icon name={item.id === 'villages' ? 'home' : 'geography'} size={19} /></span><div><strong>{geo.data?.[item.id]?.length || 0}</strong><small>{item.id === 'panchayats' ? 'Panchayats' : `${item.singular}s`}</small></div></button>)}</div>
      <section className="panel table-panel">
        <div className="table-toolbar">
          <div className="level-tabs">{levels.map((item) => <button key={item.id} className={level === item.id ? 'active' : ''} onClick={() => changeLevel(item.id)}>{item.singular}{item.id === 'panchayats' ? 's' : 's'}</button>)}</div>
          <div className="toolbar-filters">
            {config.source && <select aria-label={`Filter by ${config.parent}`} value={parentFilter} onChange={(event) => setParentFilter(event.target.value)}><option value="">All {config.parent.toLowerCase()}s</option>{(geo.data?.[config.source] || []).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select>}
            <div className="search-input"><Icon name="search" size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${config.singular.toLowerCase()}s…`} aria-label={`Search ${config.singular.toLowerCase()}s`} />{search && <button onClick={() => setSearch('')} aria-label="Clear search"><Icon name="close" size={15} /></button>}</div>
          </div>
        </div>
        <div className="table-caption"><strong>{config.singular === 'Panchayat' ? 'Panchayats' : `${config.singular}s`}</strong><span>{filtered.length} of {items.length} records</span></div>
        {filtered.length ? <div className="table-scroll"><table><thead><tr><th>{config.singular} name</th><th>Code</th><th>{config.parent || 'Level'}</th><th>Status</th><th>Last updated</th>{canManage && <th className="align-right">Actions</th>}</tr></thead><tbody>{filtered.map((item) => <tr key={item.id}><td><div className="name-cell"><span className="table-icon"><Icon name={level === 'villages' ? 'home' : 'geography'} size={17} /></span><strong>{item.name}</strong></div></td><td><code>{item.code}</code></td><td>{config.parent ? <div className="parent-cell"><span>{item[parentName[config.source]] || item[config.parentKey] || '—'}</span>{level === 'villages' && <small>{item.blockName}</small>}</div> : <span className="muted">Top level</span>}</td><td><StatusBadge status={item.active ? 'ACTIVE' : 'INACTIVE'} /></td><td className="muted">{formatDate(item.updatedAt)}</td>{canManage && <td className="align-right"><Button variant="ghost" icon="edit" onClick={() => openEdit(item)}>Edit</Button></td>}</tr>)}</tbody></table></div> : <EmptyState icon="geography" title={`No ${config.singular.toLowerCase()}s found`} description={search || parentFilter ? 'Try changing your search or filter.' : `Add your first ${config.singular.toLowerCase()} to get started.`} action={canManage && <Button icon="plus" onClick={openCreate}>Add {config.singular.toLowerCase()}</Button>} />}
      </section>
      <div className="inline-note"><Icon name="shield" size={16} /> Geography changes are restricted to Super Administrators and recorded in the audit trail.</div>

      {modal && <Modal title={`${modal.startsWith('edit-') ? 'Edit' : 'Add'} ${config.singular.toLowerCase()}`} description={config.parent ? `Choose a valid ${config.parent.toLowerCase()} and enter the new details.` : 'Create a top-level geographical record.'} onClose={() => setModal(null)}>
        <form onSubmit={save} className="modal-form stack-form">
          <Field label={`${config.singular} name`} required htmlFor="geo-name"><input id="geo-name" value={form.name || ''} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder={`Enter ${config.singular.toLowerCase()} name`} required autoFocus /></Field>
          {config.parentKey && <Field label={config.parent} required htmlFor="geo-parent"><select id="geo-parent" value={form[config.parentKey] || ''} onChange={(event) => setForm({ ...form, [config.parentKey]: event.target.value })} required><option value="">Select {config.parent.toLowerCase()}</option>{parentOptions.map((option) => <option key={option.id} value={option.id}>{option.name}{option.blockName ? ` · ${option.blockName}` : ''}</option>)}</select></Field>}
          <Field label="Code" hint="Optional. Leave blank to generate a unique code." htmlFor="geo-code"><input id="geo-code" value={form.code || ''} onChange={(event) => setForm({ ...form, code: event.target.value })} placeholder="e.g. VIL-E" /></Field>
          <label className="checkbox-label toggle-label"><input type="checkbox" checked={Boolean(form.active)} onChange={(event) => setForm({ ...form, active: event.target.checked })} /><span>Active</span></label>
          {formError && <div className="form-message form-message-error"><Icon name="alert" size={18} />{formError}</div>}
          <div className="modal-actions"><Button type="button" variant="secondary" onClick={() => setModal(null)}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : `${modal.startsWith('edit-') ? 'Save changes' : `Create ${config.singular.toLowerCase()}`}`}</Button></div>
        </form>
      </Modal>}
    </div>
  );
}
