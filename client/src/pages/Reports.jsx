import React, { useState } from 'react';
import { api, downloadCsv, queryString } from '../api';
import { useAsync } from '../hooks';
import Icon from '../components/Icons';
import { Button, EmptyState, ErrorState, Loading, PageHeader } from '../components/UI';

const reportTypes = [
  { id: 'village-summary', label: 'Village summary', description: 'Records and review status by village', icon: 'home' },
  { id: 'panchayat-summary', label: 'Panchayat summary', description: 'Village and record distribution by Panchayat', icon: 'records' },
  { id: 'block-summary', label: 'Block summary', description: 'Coverage and records by block', icon: 'geography' },
  { id: 'district-summary', label: 'District summary', description: 'Administrative coverage by district', icon: 'geography' },
  { id: 'data-quality', label: 'Data quality', description: 'Duplicates and records needing review', icon: 'alert' },
  { id: 'civic-issues', label: 'Civic issues', description: 'Aggregate issue status and categories', icon: 'reports' },
];
const columnLabels = { village: 'Village', panchayat: 'Panchayat', block: 'Block', district: 'District', state: 'State', records: 'Records', activeRecords: 'Active', reviewRecords: 'Needs review', villages: 'Villages', panchayats: 'Panchayats', reference: 'Reference', name: 'Record name', issue: 'Issue', status: 'Status', category: 'Category', issues: 'Issues' };

export default function Reports({ notify }) {
  const [reportType, setReportType] = useState('village-summary');
  const [filters, setFilters] = useState({ stateId: '', districtId: '', blockId: '', panchayatId: '', villageId: '' });
  const [exporting, setExporting] = useState(false);
  const geo = useAsync(async () => {
    const responses = await Promise.all(['states', 'districts', 'blocks', 'panchayats', 'villages'].map((level) => api(`/${level}?limit=100`)));
    return Object.fromEntries(['states', 'districts', 'blocks', 'panchayats', 'villages'].map((level, index) => [level, responses[index].items]));
  }, []);
  const report = useAsync(() => api(`/reports/${reportType}${queryString(filters)}`), [reportType, filters]);
  const definition = reportTypes.find((item) => item.id === reportType);
  const items = report.data?.items || [];
  const columns = items.length ? Object.keys(items[0]) : [];

  function updateFilter(key, value) { setFilters((current) => ({ ...current, [key]: value })); }
  async function exportReport() {
    setExporting(true);
    try {
      await downloadCsv(`/reports/${reportType}${queryString(filters)}`, `${reportType}.csv`);
      notify('Report exported as CSV');
    } catch (err) { notify(err.message, 'error'); } finally { setExporting(false); }
  }

  return <div>
    <PageHeader eyebrow="Aggregate insights" title="Reports & analytics" description="Generate authorized geographical summaries without exposing individual political preferences." actions={<div className="header-actions"><Button variant="secondary" icon="download" onClick={exportReport} disabled={exporting || !items.length}>{exporting ? 'Exporting…' : 'Export CSV'}</Button><Button variant="ghost" onClick={() => window.print()}>Print</Button></div>} />
    <div className="report-type-grid">{reportTypes.map((type) => <button key={type.id} className={reportType === type.id ? 'active' : ''} onClick={() => setReportType(type.id)}><span><Icon name={type.icon} size={20} /></span><div><strong>{type.label}</strong><small>{type.description}</small></div>{reportType === type.id && <Icon name="check" size={17} />}</button>)}</div>
    <section className="panel filter-panel report-filters"><div className="filter-grid"><select value={filters.stateId} onChange={(event) => updateFilter('stateId', event.target.value)} aria-label="Filter report by state"><option value="">All states</option>{(geo.data?.states || []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.districtId} onChange={(event) => updateFilter('districtId', event.target.value)} aria-label="Filter report by district"><option value="">All districts</option>{(geo.data?.districts || []).filter((item) => !filters.stateId || item.stateId === filters.stateId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.blockId} onChange={(event) => updateFilter('blockId', event.target.value)} aria-label="Filter report by block"><option value="">All blocks</option>{(geo.data?.blocks || []).filter((item) => !filters.districtId || item.districtId === filters.districtId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.panchayatId} onChange={(event) => updateFilter('panchayatId', event.target.value)} aria-label="Filter report by Panchayat"><option value="">All Panchayats</option>{(geo.data?.panchayats || []).filter((item) => !filters.blockId || item.blockId === filters.blockId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.villageId} onChange={(event) => updateFilter('villageId', event.target.value)} aria-label="Filter report by village"><option value="">All villages</option>{(geo.data?.villages || []).filter((item) => !filters.panchayatId || item.panchayatId === filters.panchayatId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div></section>
    <section className="panel table-panel report-panel"><div className="table-caption"><div><strong>{definition.label}</strong><span>{definition.description}</span></div><span>{report.data?.total || 0} rows</span></div>{report.loading ? <Loading label="Generating report…" /> : report.error ? <ErrorState message={report.error} onRetry={report.reload} /> : items.length ? <><div className="table-scroll"><table><thead><tr>{columns.map((column) => <th key={column}>{columnLabels[column] || column}</th>)}</tr></thead><tbody>{items.map((item, index) => <tr key={index}>{columns.map((column) => <td key={column} className={['records', 'activeRecords', 'reviewRecords', 'villages', 'panchayats', 'issues'].includes(column) ? 'numeric-cell' : ''}>{String(item[column] ?? '—')}</td>)}</tr>)}</tbody></table></div>{reportType === 'data-quality' && report.data?.summary && <div className="report-summary-note"><Icon name="alert" size={17} /><span><strong>{report.data.summary.reviewRecords}</strong> records need review · <strong>{report.data.summary.duplicateOrReviewRecords}</strong> data-quality flags</span></div>}</> : <EmptyState icon="reports" title="No report data" description="Try another geographical filter or check back after records are added." />}</section>
    <div className="inline-note"><Icon name="shield" size={16} /> Reports are scoped to your account and contain aggregate information only, except authorized data-quality references.</div>
  </div>;
}
