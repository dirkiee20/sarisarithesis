'use client';

import Icon from '@/components/Icon';

/** The confirm step before an edit is saved: what changes, an optional note. */
export default function ConfirmChanges({ title, changes, note, onNote, warning, saving, error, onClose, onSave }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-header">
          <div className="modal-title">{title}</div>
          <button className="modal-close" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        {error && <div className="error-banner" style={{ marginBottom: 12 }}>{error}</div>}
        <ul className="change-list">
          {changes.map((line) => <li key={line}>{line}</li>)}
        </ul>
        {warning && <div className="warn-panel" style={{ margin: '12px 0' }}>{warning}</div>}
        <div className="form-group" style={{ marginTop: 12 }}>
          <label className="form-label" htmlFor="change-note">Reason (kept in the edit history)</label>
          <input
            id="change-note"
            className="form-input"
            value={note}
            maxLength={300}
            placeholder="Optional, e.g. yearly price review"
            onChange={(e) => onNote(e.target.value)}
          />
        </div>
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>Back to editing</button>
          <button className="btn btn-primary" disabled={saving} onClick={onSave}>
            {saving ? 'Saving' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
