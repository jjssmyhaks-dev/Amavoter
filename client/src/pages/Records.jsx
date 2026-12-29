import React, { useMemo, useState } from 'react';
import { api, downloadExcel, queryString } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { Button, EmptyState, ErrorState, Field, IconButton, Loading, Modal, PageHeader, Pagination, StatusBadge, formatDate } from '../components/UI';

const editorRoles = ['super_admin', 'block_admin', 'panchayat_admin', 'village_coordinator'];
const ODISHA_STATE_ID = 'state-odisha';
const PURI_DISTRICT_ID = 'district-puri';

function buildHierarchyData(statesRes, districtsRes, puriRes, blocksRes, panchayatsRes, villagesRes, userRole) {
  const states = statesRes?.items || [];
  const odisha = states.find((s) => s.id === ODISHA_STATE_ID || s.name.toLowerCase() === 'odisha');
  const odishaId = odisha?.id || ODISHA_STATE_ID;

  // For now we are only operational for Odisha at district level.
  const districts = (districtsRes?.items || []).filter((d) => d.stateId === odishaId);
  const puri = districts.find((d) => d.id === PURI_DISTRICT_ID || d.name.toLowerCase() === 'puri');
  const puriId = puri?.id || PURI_DISTRICT_ID;

  const isSuperAdmin = userRole === 'super_admin';
  const usePuriHierarchy = (puriRes?.items || []).length > 0 && isSuperAdmin;

  if (usePuriHierarchy) {
    const blocks = (puriRes.blocks || []).map((b) => ({
      id: b.id,
      name: b.name,
      districtId: puriId,
      districtName: 'Puri',
      stateId: odishaId,
      stateName: 'Odisha',
    }));
    const panchayats = puriRes.items.map((gp) => ({
      id: gp.id,
      name: gp.name,
      code: gp.code,
      blockId: gp.blockId,
      blockName: gp.blockName,
      districtId: puriId,
      districtName: 'Puri',
      stateId: odishaId,
      stateName: 'Odisha',
    }));
    const villages = puriRes.items.flatMap((gp) =>
      (gp.villages || []).map((v) => ({
        id: v.id,
        name: v.name,
        code: v.code,
        panchayatId: gp.id,
        panchayatName: gp.name,
        blockId: gp.blockId,
        blockName: gp.blockName,
        districtId: puriId,
        districtName: 'Puri',
        stateId: odishaId,
        stateName: 'Odisha',
      }))
    );
    return { states, districts, blocks, panchayats, villages, odishaId, puriId };
  }

  return {
    states,
    districts,
    blocks: blocksRes?.items || [],
    panchayats: panchayatsRes?.items || [],
    villages: villagesRes?.items || [],
    odishaId,
    puriId,
  };
}

function RecordForm({ record, hierarchy, onClose, onSaved, notify }) {
  const initialStateId = record?.stateId || hierarchy.odishaId || '';
  const initialDistrictId = record?.districtId || hierarchy.puriId || '';
  const initialBlockId = record?.blockId || '';
  const initialPanchayatId = record?.panchayatId || '';

  const [geoSelection, setGeoSelection] = useState({
    stateId: initialStateId,
    districtId: initialDistrictId,
    blockId: initialBlockId,
    panchayatId: initialPanchayatId,
  });
  const [form, setForm] = useState(
    record
      ? { name: record.name, reference: record.reference, villageId: record.villageId, source: record.source, status: record.status }
      : { name: '', reference: '', villageId: '', source: 'Manual entry', status: 'ACTIVE' }
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const isOdisha = !geoSelection.stateId || geoSelection.stateId === hierarchy.odishaId;
  const availableDistricts = isOdisha ? hierarchy.districts : [];
  const isPuri = !geoSelection.districtId || geoSelection.districtId === hierarchy.puriId;
  const availableBlocks = isOdisha && isPuri ? hierarchy.blocks : [];
  const availablePanchayats = availableBlocks.length
    ? hierarchy.panchayats.filter((p) => !geoSelection.blockId || p.blockId === geoSelection.blockId)
    : [];
  const availableVillages = availablePanchayats.length
    ? hierarchy.villages.filter((v) => {
        if (geoSelection.panchayatId) return v.panchayatId === geoSelection.panchayatId;
        if (geoSelection.blockId) return v.blockId === geoSelection.blockId;
        return true;
      })
    : [];

  function handleStateChange(value) {
    setGeoSelection({ stateId: value, districtId: '', blockId: '', panchayatId: '' });
    setForm((current) => ({ ...current, villageId: '' }));
  }
  function handleDistrictChange(value) {
    setGeoSelection((current) => ({ ...current, districtId: value, blockId: '', panchayatId: '' }));
    setForm((current) => ({ ...current, villageId: '' }));
  }
  function handleBlockChange(value) {
    setGeoSelection((current) => ({ ...current, blockId: value, panchayatId: '' }));
    setForm((current) => ({ ...current, villageId: '' }));
  }
  function handlePanchayatChange(value) {
    setGeoSelection((current) => ({ ...current, panchayatId: value }));
    setForm((current) => ({ ...current, villageId: '' }));
  }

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
      <div className="form-grid-two">
        <Field label="Record name" required htmlFor="record-name"><input id="record-name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Enter permitted record name" required autoFocus /></Field>
        <Field label="Reference" hint={record ? 'References cannot be changed.' : 'Optional. Generated automatically if blank.'} htmlFor="record-reference"><input id="record-reference" value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} placeholder="AR-2026-0005" disabled={Boolean(record)} /></Field>
      </div>
      <div className="form-grid-two">
        <Field label="State" htmlFor="record-state">
          <select id="record-state" value={geoSelection.stateId} onChange={(event) => handleStateChange(event.target.value)}>
            <option value="">Select state</option>
            {hierarchy.states.map((state) => <option key={state.id} value={state.id}>{state.name}</option>)}
          </select>
        </Field>
        <Field label="District" hint={isOdisha ? 'Operational districts in Odisha.' : 'Currently operational only in Odisha.'} htmlFor="record-district">
          <select id="record-district" value={geoSelection.districtId} onChange={(event) => handleDistrictChange(event.target.value)} disabled={!isOdisha}>
            <option value="">{isOdisha ? 'Select district' : 'Not operational yet'}</option>
            {availableDistricts.map((district) => <option key={district.id} value={district.id}>{district.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="form-grid-two">
        <Field label="Block" hint={isOdisha && isPuri ? 'Blocks under Puri district.' : 'Currently operational only in Puri district.'} htmlFor="record-block">
          <select id="record-block" value={geoSelection.blockId} onChange={(event) => handleBlockChange(event.target.value)} disabled={!availableBlocks.length}>
            <option value="">{availableBlocks.length ? 'Select block' : 'No blocks available'}</option>
            {availableBlocks.map((block) => <option key={block.id} value={block.id}>{block.name}</option>)}
          </select>
        </Field>
        <Field label="Gram Panchayat" htmlFor="record-panchayat">
          <select id="record-panchayat" value={geoSelection.panchayatId} onChange={(event) => handlePanchayatChange(event.target.value)} disabled={!availablePanchayats.length}>
            <option value="">{availablePanchayats.length ? 'Select Gram Panchayat' : 'No Gram Panchayats available'}</option>
            {availablePanchayats.map((panchayat) => <option key={panchayat.id} value={panchayat.id}>{panchayat.name}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Village" required htmlFor="record-village">
        <select id="record-village" value={form.villageId} onChange={(event) => setForm({ ...form, villageId: event.target.value })} required disabled={!availableVillages.length}>
          <option value="">{availableVillages.length ? 'Select a village' : 'No villages available'}</option>
          {availableVillages.map((village) => <option key={village.id} value={village.id}>{village.name} · {village.panchayatName} · {village.blockName}</option>)}
        </select>
      </Field>
      <div className="form-grid-two">
        <Field label="Source of information" htmlFor="record-source"><input id="record-source" value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })} placeholder="e.g. Village survey" /></Field>
        <Field label="Record status" htmlFor="record-status"><select id="record-status" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}><option value="ACTIVE">Active</option><option value="REVIEW">Review</option><option value="DEACTIVATED">Deactivated</option></select></Field>
      </div>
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
    const [statesRes, districtsRes, puriRes, blocksRes, panchayatsRes, villagesRes] = await Promise.all([
      api('/states?limit=100'),
      api(`/districts?stateId=${ODISHA_STATE_ID}&limit=100`),
      api('/puri-panchayats').catch(() => ({ items: [], blocks: [] })),
      api('/blocks?limit=100'),
      api('/panchayats?limit=100'),
      api('/villages?limit=100'),
    ]);
    return buildHierarchyData(statesRes, districtsRes, puriRes, blocksRes, panchayatsRes, villagesRes, user.role);
  }, [user.role]);

  const hierarchy = useMemo(
    () => geo.data || { states: [], districts: [], blocks: [], panchayats: [], villages: [], odishaId: ODISHA_STATE_ID, puriId: PURI_DISTRICT_ID },
    [geo.data]
  );

  const [filters, setFilters] = useState({ search: '', stateId: '', districtId: '', blockId: '', panchayatId: '', villageId: '', status: '', dateFrom: '', dateTo: '' });
  const [page, setPage] = useState(1);
  const allFiltersSelected = Boolean(
    filters.stateId &&
    filters.districtId &&
    filters.blockId &&
    filters.panchayatId &&
    filters.villageId
  );
  const records = useAsync(
    () => (allFiltersSelected ? api(`/records${queryString({ ...filters, page, limit: 10 })}`) : Promise.resolve(null)),
    [allFiltersSelected, filters, page]
  );
  const [modal, setModal] = useState(null);
  const [selected, setSelected] = useState(null);
  const [exporting, setExporting] = useState(false);
  const canEdit = editorRoles.includes(user.role);

  const isOdishaSelected = !filters.stateId || filters.stateId === hierarchy.odishaId;
  const isPuriSelected = !filters.districtId || filters.districtId === hierarchy.puriId;

  const districtOptions = isOdishaSelected ? hierarchy.districts : [];
  const blockOptions = isOdishaSelected && isPuriSelected ? hierarchy.blocks : [];
  const panchayatOptions = useMemo(() => {
    if (!blockOptions.length) return [];
    return hierarchy.panchayats.filter((item) => !filters.blockId || item.blockId === filters.blockId);
  }, [blockOptions.length, hierarchy.panchayats, filters.blockId]);

  const villageOptions = useMemo(() => {
    if (!panchayatOptions.length) return [];
    return hierarchy.villages.filter((item) => {
      if (filters.panchayatId) return item.panchayatId === filters.panchayatId;
      if (filters.blockId) return item.blockId === filters.blockId;
      return true;
    });
  }, [panchayatOptions.length, hierarchy.villages, filters.panchayatId, filters.blockId]);

  function updateFilter(key, value) {
    setFilters((current) => {
      const next = { ...current, [key]: value };
      if (key === 'stateId') {
        next.districtId = '';
        next.blockId = '';
        next.panchayatId = '';
        next.villageId = '';
      } else if (key === 'districtId') {
        next.blockId = '';
        next.panchayatId = '';
        next.villageId = '';
      } else if (key === 'blockId') {
        next.panchayatId = '';
        next.villageId = '';
      } else if (key === 'panchayatId') {
        next.villageId = '';
      }
      return next;
    });
    setPage(1);
  }

  async function handleExportExcel() {
    setExporting(true);
    try {
      const filename = await downloadExcel(`/records/export${queryString(filters)}`);
      notify(`Downloaded ${filename} (includes empty Booth column)`);
    } catch (err) {
      notify(err.message || 'Excel export failed', 'error');
    } finally {
      setExporting(false);
    }
  }

  function openCreate() { setSelected(null); setModal('create'); }
  function openEdit(record) { setSelected(record); setModal('edit'); }
  function closeModal() { setModal(null); setSelected(null); }
  async function saved() { closeModal(); await records.reload(); }
  const items = records.data?.items || [];
  const pagination = records.data?.pagination;

  return <div>
    <PageHeader
      eyebrow="Authorized records"
      title="Administrative records"
      description="Create, find and maintain permitted village administrative records."
      actions={<>
        <Button variant="secondary" icon="download" onClick={handleExportExcel} disabled={!allFiltersSelected || exporting || records.loading} title={allFiltersSelected ? 'Download village records as Excel' : 'Select State, District, Block, Gram Panchayat, and Village first'}>
          {exporting ? 'Exporting…' : 'Download Excel'}
        </Button>
        {user.role === 'super_admin' && <Button variant="secondary" icon="download" onClick={() => setModal('import')}>Import electoral-roll PDF</Button>}
        <Button icon="plus" onClick={openCreate}>Add record</Button>
      </>}
    />
    <section className="panel filter-panel">
      <div className="filter-grid">
        <div className="search-input filter-search"><Icon name="search" size={18} /><input value={filters.search} onChange={(event) => updateFilter('search', event.target.value)} placeholder="Search reference or name…" aria-label="Search records" /></div>
        <select value={filters.stateId} onChange={(event) => updateFilter('stateId', event.target.value)} aria-label="Filter by state">
          <option value="">Select state</option>
          {hierarchy.states.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select value={filters.districtId} onChange={(event) => updateFilter('districtId', event.target.value)} aria-label="Filter by district" disabled={!isOdishaSelected}>
          <option value="">{isOdishaSelected ? 'Select district' : 'Odisha only'}</option>
          {districtOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select value={filters.blockId} onChange={(event) => updateFilter('blockId', event.target.value)} aria-label="Filter by block" disabled={!blockOptions.length}>
          <option value="">{blockOptions.length ? 'Select block' : 'No blocks'}</option>
          {blockOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select value={filters.panchayatId} onChange={(event) => updateFilter('panchayatId', event.target.value)} aria-label="Filter by Gram Panchayat" disabled={!panchayatOptions.length}>
          <option value="">{panchayatOptions.length ? 'Select Gram Panchayat' : 'No Panchayats'}</option>
          {panchayatOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select value={filters.villageId} onChange={(event) => updateFilter('villageId', event.target.value)} aria-label="Filter by village" disabled={!villageOptions.length}>
          <option value="">{villageOptions.length ? 'Select village' : 'No villages'}</option>
          {villageOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        <select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)} aria-label="Filter by status"><option value="">Any status</option><option value="ACTIVE">Active</option><option value="REVIEW">Review</option><option value="DEACTIVATED">Deactivated</option></select>
        <button className="button button-ghost clear-filters" onClick={() => { setFilters({ search: '', stateId: '', districtId: '', blockId: '', panchayatId: '', villageId: '', status: '', dateFrom: '', dateTo: '' }); setPage(1); }}><Icon name="close" size={16} /> Reset</button>
      </div>
      <details className="date-filters"><summary><Icon name="filter" size={15} /> Date range</summary><div><label>From <input type="date" value={filters.dateFrom} onChange={(event) => updateFilter('dateFrom', event.target.value)} /></label><label>To <input type="date" value={filters.dateTo} onChange={(event) => updateFilter('dateTo', event.target.value)} /></label></div></details>
    </section>
    {allFiltersSelected ? (
      <section className="panel table-panel"><div className="table-caption"><strong>Record register</strong><span>{pagination?.total || 0} authorized records</span></div>{records.loading ? <Loading label="Searching records…" /> : records.error ? <ErrorState message={records.error} onRetry={records.reload} /> : items.length ? <><div className="table-scroll"><table><thead><tr><th>Reference / name</th><th>Village</th><th>Panchayat</th><th>Status</th><th>Last updated</th><th className="align-right">Actions</th></tr></thead><tbody>{items.map((record) => <tr key={record.id}><td><div className="record-name-cell"><strong>{record.reference}</strong><span>{record.name}{record.duplicateFlag && <span className="duplicate-dot" title="Possible duplicate" />}</span></div></td><td><strong className="table-primary">{record.villageName}</strong><small className="table-secondary">{record.districtName}</small></td><td>{record.panchayatName}<small className="table-secondary">{record.blockName}</small></td><td><StatusBadge status={record.status} /></td><td className="muted">{formatDate(record.updatedAt)}</td><td className="align-right"><div className="row-actions"><IconButton icon="eye" label={`View ${record.reference}`} onClick={() => { setSelected(record); setModal('view'); }} />{canEdit && <IconButton icon="edit" label={`Edit ${record.reference}`} onClick={() => openEdit(record)} />}</div></td></tr>)}</tbody></table></div><Pagination pagination={pagination} onPage={setPage} /></> : <EmptyState icon="records" title="No records found" description="Try adjusting your filters or add a new authorized record." action={<Button icon="plus" onClick={openCreate}>Add record</Button>} />}</section>
    ) : (
      <section className="panel table-panel"><EmptyState icon="filter" title="Select all location options" description="Choose State, District, Block, Gram Panchayat, and Village above to view the record register and download the Excel file." /></section>
    )}
    <div className="inline-note"><Icon name="shield" size={16} /> Duplicate candidates are marked for review. Corrections and deletions always require an approval workflow. Excel exports include an empty Booth column for later entry.</div>
    {modal === 'create' && <RecordForm hierarchy={hierarchy} onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'import' && <ElectoralRollImport onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'edit' && selected && <RecordForm record={selected} hierarchy={hierarchy} onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'view' && selected && <RecordDetails record={selected} canEdit={canEdit} onClose={closeModal} onEdit={() => openEdit(selected)} onRequest={(type) => setModal(type)} onHistory={() => setModal('history')} />}
    {(modal === 'correction' || modal === 'deletion') && selected && <RequestForm record={selected} type={modal} onClose={closeModal} onSaved={saved} notify={notify} />}
    {modal === 'history' && selected && <HistoryModal record={selected} onClose={closeModal} />}
  </div>;
}
