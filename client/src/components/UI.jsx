import React from 'react';
import Icon from './Icons';

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Button({ children, variant = 'primary', icon, className = '', ...props }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{icon && <Icon name={icon} size={17} />}{children}</button>;
}

export function IconButton({ icon, label, className = '', ...props }) {
  return <button className={`icon-button ${className}`} aria-label={label} title={label} {...props}><Icon name={icon} size={18} /></button>;
}

export function StatusBadge({ status }) {
  const value = String(status || '').toLowerCase().replaceAll('_', '-');
  return <span className={`status-badge status-${value}`}><span className="status-dot" />{String(status || 'Unknown').replaceAll('_', ' ')}</span>;
}

export function Modal({ title, description, onClose, children, wide = false }) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-header">
          <div><h2 id="modal-title">{title}</h2>{description && <p>{description}</p>}</div>
          <IconButton icon="close" label="Close dialog" onClick={onClose} />
        </div>
        {children}
      </section>
    </div>
  );
}

export function Field({ label, required, error, hint, children, htmlFor }) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}{required && <span className="required"> *</span>}</label>
      {children}
      {hint && !error && <small className="field-hint">{hint}</small>}
      {error && <small className="field-error">{error}</small>}
    </div>
  );
}

export function Loading({ label = 'Loading…' }) {
  return <div className="loading-state"><span className="spinner" /><span>{label}</span></div>;
}

export function EmptyState({ icon = 'records', title, description, action }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name={icon} size={26} /></span><h3>{title}</h3><p>{description}</p>{action}</div>;
}

export function ErrorState({ message, onRetry }) {
  return <div className="error-state"><Icon name="alert" size={22} /><div><strong>We couldn’t load this view</strong><p>{message}</p></div>{onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}</div>;
}

export function Pagination({ pagination, onPage }) {
  if (!pagination || pagination.totalPages <= 1) return null;
  return (
    <div className="pagination">
      <span>Page {pagination.page} of {pagination.totalPages} · {pagination.total} total</span>
      <div><Button variant="secondary" disabled={pagination.page <= 1} onClick={() => onPage(pagination.page - 1)}>Previous</Button><Button variant="secondary" disabled={pagination.page >= pagination.totalPages} onClick={() => onPage(pagination.page + 1)}>Next</Button></div>
    </div>
  );
}

export function Toast({ toast, onClose }) {
  if (!toast) return null;
  return <div className={`toast toast-${toast.type || 'success'}`} role="status"><Icon name={toast.type === 'error' ? 'alert' : 'check'} size={19} /><span>{toast.message}</span><IconButton icon="close" label="Dismiss" onClick={onClose} /></div>;
}

export function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

export function roleName(role) {
  return ({
    super_admin: 'Super Admin', block_admin: 'Block Admin', panchayat_admin: 'Panchayat Admin',
    village_coordinator: 'Village Coordinator', data_operator: 'Data Operator', leader: 'Leader', reporting_user: 'Leader',
  })[role] || role;
}
