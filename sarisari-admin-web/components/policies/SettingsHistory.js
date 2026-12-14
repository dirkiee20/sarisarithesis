'use client';

import { formatDateTime } from '@/lib/format';

const day = (value) =>
  new Date(`${String(value).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  });

function eventLabel(entry) {
  if (entry.event === 'scheduled') return `planned to start ${day(entry.effective_on)}`;
  if (entry.event === 'took_effect') return 'planned change took effect';
  if (entry.event === 'cancelled') return 'planned change cancelled';
  return '';
}

/** Who changed the plans or rules, when, and what changed. */
export default function SettingsHistory({ history }) {
  return (
    <div className="card section">
      <div className="card-header">
        <div>
          <div className="card-title">Edit history</div>
          <div className="card-subtitle">Every change to the plans and rules, newest first</div>
        </div>
      </div>
      {!history.length ? (
        <div className="empty-state" style={{ padding: 24 }}>No edits yet. The plans and rules are as shipped.</div>
      ) : (
        <div className="timeline">
          {history.map((entry) => (
            <div key={entry.id} className="timeline-step">
              <div className="timeline-code">{entry.key === 'plans' ? 'Plans' : 'Rules'}</div>
              <div>
                <h4>{entry.changed_by_name || 'An admin'}</h4>
                <div className="timeline-when">
                  {formatDateTime(entry.created_at)}
                  {eventLabel(entry) ? ` · ${eventLabel(entry)}` : ''}
                </div>
                <ul className="change-list">
                  {(entry.changes || []).map((line) => <li key={line}>{line}</li>)}
                </ul>
                {entry.note && <div className="timeline-action"><b>Reason:</b> {entry.note}</div>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
