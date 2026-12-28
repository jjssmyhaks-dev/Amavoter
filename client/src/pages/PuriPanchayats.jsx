import React, { useMemo, useState } from 'react';
import { api } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { EmptyState, ErrorState, Loading, PageHeader } from '../components/UI';

const number = (value) => Number(value || 0).toLocaleString('en-IN');

export default function PuriPanchayats() {
  const { data, loading, error, reload } = useAsync(() => api('/puri-panchayats'), []);
  const [search, setSearch] = useState('');
  const [blockId, setBlockId] = useState('');
  const items = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (data?.items || []).filter((item) => {
      const matchesBlock = !blockId || item.blockId === blockId;
      if (!matchesBlock) return false;
      if (!query) return true;
      const gpText = `${item.name} ${item.code} ${item.blockName}`.toLowerCase();
      const villageText = (item.villages || []).map((village) => `${village.name} ${village.code}`).join(' ').toLowerCase();
      return gpText.includes(query) || villageText.includes(query);
    });
  }, [data, search, blockId]);
  const unresolved = data?.unresolved || [];
  const quality = data?.dataQuality || {};

  if (loading) return <Loading label="Loading Puri Panchayats and villages…" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  return <div>
    <PageHeader
      eyebrow="Odisha · Puri district"
      title="Puri Panchayats & Villages"
      description={`A block-wise reference hierarchy for ${number(data?.total)} Gram Panchayats and ${number(data?.villageTotal)} mapped villages in Puri district, Odisha.`}
      actions={<>
        <a className="button button-secondary" href={data?.source?.url} target="_blank" rel="noreferrer"><Icon name="download" size={17} /> Official GP source</a>
        <a className="button button-secondary" href={data?.villageSource?.primary?.url} target="_blank" rel="noreferrer"><Icon name="download" size={17} /> Village source</a>
      </>}
    />
    <section className="puri-summary">
      <div><span className="summary-icon summary-green"><Icon name="geography" size={22} /></span><p><strong>{number(data?.total)}</strong><small>Gram Panchayats</small></p></div>
      <div><span className="summary-icon summary-blue"><Icon name="geography" size={22} /></span><p><strong>{number(data?.blocks?.length)}</strong><small>Blocks</small></p></div>
      <div><span className="summary-icon summary-violet"><Icon name="home" size={22} /></span><p><strong>{number(data?.villageTotal)}</strong><small>Mapped villages</small></p></div>
      <div><span className="summary-icon summary-amber"><Icon name="alert" size={22} /></span><p><strong>{number(unresolved.length)}</strong><small>Need GP review</small></p></div>
    </section>
    <section className="panel filter-panel"><div className="puri-filters">
      <div className="search-input"><Icon name="search" size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search Panchayat, village, code or block…" aria-label="Search Puri Panchayats and villages" /></div>
      <select value={blockId} onChange={(event) => setBlockId(event.target.value)} aria-label="Filter Puri Panchayats by block"><option value="">All blocks</option>{(data?.blocks || []).map((block) => <option key={block.id} value={block.id}>{block.name}</option>)}</select>
      {(search || blockId) && <button className="button button-ghost" onClick={() => { setSearch(''); setBlockId(''); }}><Icon name="close" size={16} /> Clear</button>}
    </div></section>
    <section className="panel table-panel puri-panel">
      <div className="table-caption"><strong>Block-wise Panchayat and village directory</strong><span>Showing {items.length} of {number(data?.total)} GPs · expand a row to list its villages</span></div>
      {items.length ? <div className="table-scroll puri-table-scroll"><table><thead><tr><th>GP code</th><th>Gram Panchayat</th><th>Block</th><th>Villages</th><th>District</th><th>State</th></tr></thead><tbody>
        {items.map((item) => <tr key={item.id}>
          <td><code>{item.code}</code></td>
          <td><div className="name-cell"><span className="table-icon"><Icon name="geography" size={16} /></span><strong>{item.name}</strong></div></td>
          <td>{item.blockName}</td>
          <td><details className="village-details"><summary>{number(item.villageCount)} villages</summary><div className="village-list">{(item.villages || []).length ? <ul>{item.villages.map((village) => <li key={village.id}><strong>{village.name}</strong><code>{village.code}</code></li>)}</ul> : <span className="muted">No mapped villages in the available scope.</span>}</div></details></td>
          <td>{item.districtName}</td><td>{item.stateName}</td>
        </tr>)}
      </tbody></table></div> : <EmptyState icon="geography" title="No Panchayats or villages found" description="Try a different search or block filter." />}
    </section>
    {unresolved.length > 0 && <section className="panel unresolved-panel">
      <div className="table-caption"><strong>Villages needing an explicit GP mapping</strong><span>{unresolved.length} source records · not guessed or silently omitted</span></div>
      <ul>{unresolved.map((item) => <li key={`${item.sourceRow}-${item.villageCode}`}><div><strong>{item.name}</strong><code>LGD {item.villageCode}</code></div><span>{item.block} · {item.reason}</span></li>)}</ul>
    </section>}
    <div className="inline-note source-note"><Icon name="shield" size={16} /><span>GP names come from the <a href={data?.source?.url} target="_blank" rel="noreferrer">official Puri district Block Wise GP List</a>. Villages use the 2022 LGD dump, supplemented only by explicit 2026 LGD village-code mappings. Delang and Nimapara are shown as Delanga and Nimapada.</span></div>
    {(quality.duplicateVillageNames?.length > 0 || quality.ignoredBlankRows?.length > 0) && <details className="data-quality-details"><summary>Import and duplicate-handling notes</summary><div>
      {(quality.duplicateVillageNames || []).map((item) => <p key={`${item.panchayatCode}-${item.name}`}><strong>Duplicate name retained:</strong> {item.name} in {item.panchayatName} has distinct LGD codes {item.villageCodes.join(' and ')}; both records are kept.</p>)}
      {(quality.duplicateSourceRows || []).length > 0 && <p><strong>Duplicate source rows:</strong> {quality.duplicateSourceRows.length} current-snapshot codes had a blank and a mapped row; only the explicit mapped row was imported.</p>}
      {(quality.ignoredBlankRows || []).map((item, index) => <p key={index}><strong>Blank source row excluded:</strong> {item.reason}.</p>)}
      {(quality.multiGpConflicts || []).length === 0 && <p><strong>Multi-GP conflicts:</strong> none found in the final mapped dataset.</p>}
    </div></details>}
  </div>;
}
