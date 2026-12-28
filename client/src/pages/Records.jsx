import React, { useState } from 'react';
import { api, queryString } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { Button, EmptyState, ErrorState, Field, IconButton, Loading, Modal, PageHeader, Pagination, StatusBadge, formatDate } from '../components/UI';

const levels = ['states', 'districts', 'blocks', 'panchayats', 'villages'];
const editorRoles = ['super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator'];

function RecordForm({ record, villages, onClose, onSaved, notify }) {
  const [form, setForm] = useState(record ? { name: record.name, reference: record.reference, villageId: record.villageId, source: record.source, status: record.status } : { name: '', reference: '', villageId: '', source: 'Manual entry', status: 'ACTIVE' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      const payload = { ...form };
      if (record) delete payload.reference;
      await api(record ? `/records/${record.id}` : '/records', { method: record ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      notify(`Record ${record ? 'updated' : 'created'} successfully`);
      onSaved();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  return <Modal title={record ? `Edit ${record.reference}` : 'Add administrative record'} description="Only permitted administrative information should be entered." onClose={onClose} wide>
    <form onSubmit={submit} className="modal-form stack-form">
      <div className="form-grid-two"><Field label="Record name" required htmlFor="record-name"><input id="record-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Enter permitted record name" required autoFocus /></Field><Field label="Reference" hint={record ? 'References cannot be changed.' : 'Optional. Generated automatically if blank.'} htmlFor="record-reference"><input id="record-reference" value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} placeholder="AR-2026-0005" disabled={Boolean(record)} /></Field></div>
      <Field label="Village" required htmlFor="record-village"><select id="record-village" value={form.villageId} onChange={(event) => setForm({ ...form, villageId: event.target.value })} required><option value="">Select a village</option>{villages.map((village) => <option key={village.id} value={village.id}>{village.name} · {village.panchayatName} · {village.blockName}</option>)}</select></Field>
      <div className="form-grid-two"><Field label="Source of information" htmlFor="record-source"><input id="record-source" value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })} placeholder="e.g. Village survey" /></Field><Field label="Record status" htmlFor="record-status"><select id="record-status" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="ACTIVE">Active</option><option value="REVIEW">Review</option><option value="DEACTIVATED">Deactivated</option></select></Field></div>
      {error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}
      <div className="modal-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Saving…' : record ? 'Save changes' : 'Create record'}</Button></div>
    </form>
  </Modal>;
}

function ElectoralRollImport({ onClose, onSaved, notify }) {
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (!file) { setError('Select the original Brahmagiri electoral-roll PDF.'); return; }
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) { setError('Only PDF files can be imported.'); return; }
    setSaving(true); setError('');
    try {
      const encoded = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
      const result = await api('/records/import-electoral-roll', { method: 'POST', body: JSON.stringify({ filename: file.name, pdfBase64: encoded }) });
      notify(`${result.entries} Brahmagiri voter records imported (${result.created} new, ${result.updated} updated).`);
      onSaved();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  return <Modal title="Import Brahmagiri electoral roll" description="Target: Brahmagiri village · Brahmagiri Panchayat. Upload any Brahmagiri Assembly Constituency 108 part. Names and voter details remain in Odia." onClose={onClose} wide>
    <form onSubmit={submit} className="modal-form stack-form"><Field label="Electoral-roll PDF" required htmlFor="electoral-roll-pdf"><input id="electoral-roll-pdf" type="file" accept="application/pdf,.pdf" onChange={(event) => setFile(event.target.files?.[0] || null)} required /><small className="field-hint">The original text-based PDF is read directly. The file is not kept after import.</small></Field>
      <div className="inline-note"><Icon name="shield" size={16} />The importer detects the roll part, validates Brahmagiri and stores EPIC number, relation, house number, age and gender with the Odia name. Scanned PDFs without selectable text require Odia OCR.</div>
      {error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}
      <div className="modal-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Importing…' : 'Import PDF'}</Button></div>
    </form>
  </Modal>;
}

function RequestForm({ record, type, onClose, onSaved, notify }) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const correction = type === 'correction';
  async function submit(event) {
    event.preventDefault(); setSaving(true); setError('');
    try {
      await api(`/records/${record.id}/${correction ? 'corrections' : 'deletion-requests'}`, { method: 'POST', body: JSON.stringify(correction ? { details: value } : { reason: value }) });
      notify(`${correction ? 'Correction' : 'Deletion'} request submitted for review`);
      onSaved();
    } catch (err) { setError(err.message); } finally { setSaving(false); }
  }
  return <Modal title={`${correction ? 'Request a correction' : 'Request deletion'}`} description={`${record.reference} · This does not change the record until approved.`} onClose={onClose}>
    <form onSubmit={submit} className="modal-form stack-form"><Field label={correction ? 'Proposed correction' : 'Reason for deletion'} required htmlFor="request-reason"><textarea id="request-reason" rows="5" value={value} onChange={(event) => setValue(event.target.value)} placeholder={correction ? 'Describe the correction and its authorized source…' : 'Explain why this record should be reviewed for deletion…'} required /></Field>{error && <div className="form-message form-message-error"><Icon name="alert" size={18} />{error}</div>}<div className="modal-actions"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" variant={correction ? 'primary' : 'danger'} disabled={saving}>{saving ? 'Submitting…' : 'Submit request'}</Button></div></form>
  </Modal>;
}

function HistoryModal({ record, onClose }) {
  const { data, loading, error, reload } = useAsync(() => api(`/records/${record.id}/history?limit=100`), [record.id]);
  return <Modal title="Record history" description={`${record.reference} · Append-only activity trail`} onClose={onClose} wide>{loading ? <Loading label="Loading history…" /> : error ? <ErrorState message={error} onRetry={reload} /> : data?.items?.length ? <div className="history-list">{data.items.map((item) => <div className="history-item" key={item.id}><span className="history-marker" /><div><strong>{item.action.replaceAll('.', ' · ')}</strong><p>{item.userName} · {formatDate(item.createdAt)}</p>{item.details && Object.keys(item.details).length > 0 && <pre>{JSON.stringify(item.details, null, 2)}</pre>}</div></div>)}</div> : <EmptyState icon="clock" title="No history yet" description="Record changes will appear here." />}</Modal>;
}

function RecordDetails({ record, canEdit, onClose, onEdit, onRequest, onHistory }) {
  const electoral = record.electoralRoll;
  return <Modal title={record.reference} description="Administrative record details" onClose={onClose} wide><div className="record-detail-content"><div className="record-detail-heading"><div><StatusBadge status={record.status} />{record.duplicateFlag && <span className="duplicate-badge"><Icon name="alert" size={13} /> Possible duplicate</span>}</div><Button variant="secondary" icon="clock" onClick={onHistory}>View history</Button></div><dl className="detail-grid"><div><dt>Record name</dt><dd>{record.name}</dd></div><div><dt>Village</dt><dd>{record.villageName} <small>{record.villageCode}</small></dd></div><div><dt>Panchayat</dt><dd>{record.panchayatName}</dd></div><div><dt>Block</dt><dd>{record.blockName}</dd></div><div><dt>District</dt><dd>{record.districtName}</dd></div><div><dt>State</dt><dd>{record.stateName}</dd></div><div><dt>Source</dt><dd>{record.source}</dd></div><div><dt>Last updated</dt><dd>{formatDate(record.updatedAt)}</dd></div></dl>{electoral && <><h3 className="detail-section-heading">Electoral-roll details</h3><dl className="detail-grid"><div><dt>EPIC number</dt><dd>{electoral.epicNumber}</dd></div><div><dt>Serial number</dt><dd>{electoral.serialNumber}</dd></div><div><dt>{electoral.relationLabel}</dt><dd>{electoral.relationName}</dd></div><div><dt>ଘର ନଂ</dt><dd>{electoral.houseNumber}</dd></div><div><dt>ବୟସ</dt><dd>{electoral.age}</dd></div><div><dt>ଲିଙ୍ଗ</dt><dd>{electoral.gender}</dd></div><div><dt>Roll</dt><dd>{electoral.rollYear} · Part {electoral.partNumber}</dd></div><div><dt>Assembly constituency</dt><dd>{electoral.assemblyConstituency}</dd></div></dl></>}{record.duplicateFlag && <div className="form-message form-message-warning"><Icon name="alert" size={18} />This record may duplicate another record in the same village. Review before approving.</div>}<div className="modal-actions modal-actions-split"><div>{canEdit && <Button variant="secondary" icon="edit" onClick={onEdit}>Edit record</Button>}</div><div><Button variant="secondary" onClick={() => onRequest('correction')}>Request correction</Button><Button variant="danger" onClick={() => onRequest('deletion')}>Request deletion</Button></div></div></div></Modal>;
}

export default function Records({ user, notify }) {
  const geo = useAsync(async () => {
    const responses = await Promise.all(levels.map((level) => api(`/${level}?limit=100`)));
    return Object.fromEntries(levels.map((level, index) => [level.id, responses[index].items]));
  }, []);
  const [filters, setFilters] = useState({ search: '', stateId: '', districtId: '', blockId: '', panchayatId: '', villageId: '', status: '', dateFrom: '', dateTo: '' });
  const [page, setPage] = useState(1);
  const records = useAsync(() => api(`/records${queryString({ ...filters, page, limit: 10 })}`), [filters, page]);
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState(null);
  const canEdit = editorRoles.includes(user.role);
  const villages = geo.data?.villages || [];

  function updateFilter(key, value) { setFilters((current) => ({ ...current, [key]: value })); setPage(1); }
  function openCreate() { setSelected(null); setModal('create'); }
  function openEdit(record) { setSelected(record); setModal('edit'); }
  function closeModal() { setModal(null); setSelected(null); }
  async function saved() { closeModal(); await records.reload(); }
  const items = records.data?.items || [];
  const pagination = records.data?.pagination;

  return <div>
    <PageHeader eyebrow="Authorized records" title="Administrative records" description="Create, find and maintain permitted village administrative records." actions={<>{user.role === 'super_admin' && <Button variant="secondary" icon="download" onClick={() => setModal('import')}>Import electoral-roll PDF</Button>}<Button icon="plus" onClick={openCreate}>Add record</Button></>} />
    <section className="panel filter-panel"><div className="filter-grid"><div className="search-input filter-search"><Icon name="search" size={18} /><input value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Search reference or name…" aria-label="Search records" /></div><select value={filters.stateId} onChange={(event) => updateFilter('stateId', event.target.value)} aria-label="Filter by state"><option value="">All states</option>{(geo.data?.states || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.districtId} onChange={(event) => updateFilter('districtId', event.target.value)} aria-label="Filter by district"><option value="">All districts</option>{(geo.data?.districts || []).filter((item) => !filters.stateId || item.stateId === filters.stateId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.blockId} onChange={(event) => updateFilter('blockId', event.target.value)} aria-label="Filter by block"><option value="">All blocks</option>{(geo.data?.blocks || []).filter((item) => !filters.districtId || item.districtId === filters.districtId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.panchayatId} onChange={(event) => updateFilter('panchayatId', event.target.value)} aria-label="Filter by Panchayat"><option value="">All Panchayats</option>{(geo.data?.panchayats || []).filter((item) => !filters.blockId || item.blockId === filters.blockId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.villageId} onChange={(event) => updateFilter('villageId', event.target.value)} aria-label="Filter by village"><option value="">All villages</option>{villages.filter((item) => !filters.panchayatId || item.panchayatId === filters.panchayatId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)} aria-label="Filter by status"><option value="">Any status</option><option value="ACTIVE">Active</option><option value="REVIEW">Review</option><option value="DEACTIVATED">Deactivated</option></select><button className="button button-ghost clear-filters" onClick={() => { setFilters({ search: '', stateId: '', districtId: '', blockId: '', panchayatId: '', villageId: '', status: '', dateFrom: '', dateTo: '' }); setPage(1); }}><Icon name="close" size={16} /> Reset</button></div><details className="date-filters"><summary><Icon name="filter" size={15} /> Date range</summary><div><label>From <input type="date" value={filters.dateFrom} onChange={(event) => updateFilter('dateFrom', event.target.value)} /></label><label>To <input type="date" value={filters.dateTo} onChange={(event) => updateFilter('dateTo', event.target.value)} /></label></div></details></section>
    <section className="panel table-panel"><div className="table-caption"><strong>Record register</strong><span>{pagination?.total || 0} authorized records</span></div>{records.loading ? <Loading label="Searching records…" /> : records.error ? <ErrorState message={records.error} onRetry={records.reload} /> : items.length ? <><div className="table-scroll"><table><thead><tr><th>Reference / name</th><th>Village</th><th>Panchayat</th><th>Status</th><th>Last updated</th><th className="align-right">Actions</th></tr></thead><tbody>{items.map((record) => <tr key={record.id}><td><div className="record-name-cell"><strong>{record.reference}</strong><span>{record.name}{record.duplicateFlag && <span className="duplicate-dot" title="Possible duplicate" />}</span></div></td><td><strong className="table-primary">{record.villageName}</strong><small className="table-secondary">{record.districtName}</small></td><td>{record.panchayatName}<small className="table-secondary">{record.blockName}</small></td><td><StatusBadge status={record.status} /></td><td className="muted">{formatDate(record.updatedAt)}</td><td className="align-right"><div className="row-actions"><IconButton icon="eye" label={`View ${record.reference}`} onClick={() => { setSelected(record); setModal('view'); }} />{canEdit && <IconButton icon="edit" label={`Edit ${record.reference}`} onClick={() => openEdit(record)} />}</div></td></tr>)}</tbody></table></div><Pagination pagination={pagination} onPage={setPage} /></> : <EmptyState icon="records" title="No records found" description="Try adjusting your filters or add a new authorized record." action={<Button icon="plus" onClick={openCreate}>Add record</Button>} />}</section>
    <div className="inline-note"><Icon name="shield" size={16} /> Duplicate candidates are marked for review. Corrections and deletions always require an approval workflow.</div>
    {modal === 'create' && <RecordForm villages={villages} onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'import' && <ElectoralRollImport onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'edit' && selected && <RecordForm record={selected} villages={villages} onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'view' && selected && <RecordDetails record={selected} canEdit={canEdit} onClose={closeModal} onEdit={() => openEdit(selected)} onRequest={(type) => setModal(type)} onHistory={() => setModal('history')} />}
    {(modal === 'correction' || modal === 'deletion') && selected && <RequestForm record={selected} type={modal} onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'history' && selected && <HistoryModal record={selected} onClose={closeModal} />}
  </div>;
}
