import React, { useState } from 'react';
import { Check, Loader, Sparkles, X } from 'lucide-react';
import apiClient from '@/lib/apiClient';
import { rookFormContext } from '@/privacy/rookFormContext';

// Labels for the boxes the importer lets Rook fill (see ROOK_FILLABLE in
// backend/routes/campaign_workbook_import.py).
const FIELD_LABELS = {
  role: 'Role',
  race: 'Race',
  alignment: 'Alignment',
  description: 'Description',
  appearance: 'Appearance',
  personality: 'Personality',
  backstory: 'Backstory',
  location_type: 'Location type',
  notes: 'Notes',
  summary: 'Summary',
  hook: 'Hook',
  gm_notes: 'GM notes',
};
// Mirrors the text and identity fields in rook_fillable_records.
const CONTEXT_FIELDS = {
  NPC: ['name', 'role', 'race', 'alignment', 'description', 'appearance', 'personality', 'backstory'],
  LOCATION: ['name', 'location_type', 'description', 'notes'],
  QUEST: ['title', 'summary', 'hook', 'gm_notes'],
};
const SECTION_LABELS = { NPC: 'Person', LOCATION: 'Place', QUEST: 'Quest' };
const FORM_SECTIONS = { NPC: 'gm_npc', LOCATION: 'gm_location', QUEST: 'gm_quest' };
const FILL_PROMPT = 'Suggest values for the empty boxes that fit what is already filled in for this campaign record.';

export const fieldLabel = (field) => FIELD_LABELS[field] || field;
export const recordKey = (record) => `${record.section}:${record.index}`;

/** The accepted suggestions, in the shape the importer's rook_additions field expects. */
export function additionsPayload(accepted) {
  return Object.values(accepted || {})
    .filter((entry) => entry && Object.keys(entry.fields || {}).length > 0)
    .map(({ section, index, name, fingerprint, fields }) => ({ section, index, name, fingerprint, fields }));
}

function readError(error) {
  // The GM said no to the "Use Rook AI?" prompt: nothing was sent.
  if (error?.code === 'RQK_AI_CONSENT_CANCELLED') {
    return 'Rook was not used, because Rook AI is not allowed on this device. Ask again to allow it.';
  }
  const detail = error?.formattedDetail || error?.response?.data?.detail;
  return typeof detail === 'string' ? detail : 'Rook could not suggest anything right now.';
}

/**
 * Rook proposes text for a workbook record's blank boxes. Nothing is used
 * until the GM picks "Use"; the importer then fills only boxes that are
 * still blank in the file.
 */
export default function WorkbookRookSuggestions({ records = [], campaignId = '', accepted = {}, onAcceptedChange, disabled = false }) {
  const [drafts, setDrafts] = useState({});
  const [loadingKey, setLoadingKey] = useState('');
  const [errors, setErrors] = useState({});
  if (!records.length) return null;

  const usedCount = additionsPayload(accepted).reduce((sum, entry) => sum + Object.keys(entry.fields).length, 0);

  const ask = async (record) => {
    const key = recordKey(record);
    setLoadingKey(key);
    setErrors((prev) => ({ ...prev, [key]: '' }));
    // A fresh ask replaces the old suggestions, so earlier picks go with them.
    if (accepted[key]) {
      const { [key]: _dropped, ...rest } = accepted;
      onAcceptedChange?.(rest);
    }
    try {
      const response = await apiClient.post('/rook/form-fill', {
        section: FORM_SECTIONS[record.section] || record.section,
        prompt: FILL_PROMPT,
        campaign_id: campaignId,
        fields: record.blank.map((name) => ({ name, label: fieldLabel(name), field_type: 'text' })),
        current_values: rookFormContext(record.values, CONTEXT_FIELDS[record.section] || []),
        only_empty: true,
      }, { timeout: 60000 });
      const suggestions = response.data?.suggestions || {};
      const usable = Object.fromEntries(
        Object.entries(suggestions).filter(([field, value]) => record.blank.includes(field) && typeof value === 'string' && value.trim()),
      );
      setDrafts((prev) => ({ ...prev, [key]: usable }));
      if (!Object.keys(usable).length) setErrors((prev) => ({ ...prev, [key]: 'Rook had nothing to suggest for this one.' }));
    } catch (failure) {
      setErrors((prev) => ({ ...prev, [key]: readError(failure) }));
    } finally {
      setLoadingKey('');
    }
  };

  const setUsed = (record, field, value) => {
    const key = recordKey(record);
    const current = accepted[key] || {
      section: record.section, index: record.index, name: record.name, fingerprint: record.fingerprint, fields: {},
    };
    const fields = { ...current.fields };
    if (value === null) delete fields[field];
    else fields[field] = value;
    onAcceptedChange?.({ ...accepted, [key]: { ...current, fields } });
  };

  return (
    <details className="rqk-workbook-rook" data-testid="workbook-rook">
      <summary>
        <Sparkles size={15} aria-hidden="true" /> Ask Rook to fill blank boxes
        <span className="rqk-workbook-rook-count">
          {usedCount ? ` · ${usedCount} ${usedCount === 1 ? 'suggestion' : 'suggestions'} chosen` : ` · ${records.length} ${records.length === 1 ? 'record' : 'records'}`}
        </span>
      </summary>
      <p className="rqk-workbook-hint">Rook only suggests text for empty boxes. Pick the ones you want; anything you typed is never changed.</p>
      <ul className="rqk-workbook-rook-list">
        {records.map((record) => {
          const key = recordKey(record);
          const draft = drafts[key];
          const chosen = accepted[key]?.fields || {};
          const label = record.name || `${SECTION_LABELS[record.section] || record.section} ${record.index + 1}`;
          return (
            <li key={key} className="rqk-workbook-rook-record" data-testid={`workbook-rook-${key}`}>
              <div className="rqk-workbook-rook-head">
                <div>
                  <strong>{label}</strong>
                  <span>{SECTION_LABELS[record.section] || record.section} · blank: {record.blank.map(fieldLabel).join(', ')}</span>
                </div>
                <button
                  type="button"
                  className="rqk-workbook-secondary"
                  disabled={disabled || Boolean(loadingKey)}
                  onClick={() => ask(record)}
                  aria-label={`Ask Rook to fill blank boxes for ${label}`}
                >
                  {loadingKey === key ? <Loader size={15} className="animate-spin" /> : <Sparkles size={15} />}
                  {loadingKey === key ? 'Asking…' : draft ? 'Ask again' : 'Ask Rook'}
                </button>
              </div>
              {errors[key] && <p className="rqk-workbook-hint" role="status">{errors[key]}</p>}
              {draft && Object.entries(draft).map(([field, value]) => {
                const used = chosen[field] === value;
                return (
                  <div key={field} className={`rqk-workbook-rook-field${used ? ' is-used' : ''}`}>
                    <span className="rqk-workbook-rook-label">{fieldLabel(field)} <em>Rook suggestion</em></span>
                    <p>{value}</p>
                    <button
                      type="button"
                      className="rqk-workbook-secondary"
                      aria-pressed={used}
                      disabled={disabled}
                      onClick={() => setUsed(record, field, used ? null : value)}
                      aria-label={`${used ? 'Stop using' : 'Use'} Rook's ${fieldLabel(field).toLowerCase()} for ${label}`}
                    >
                      {used ? <><X size={14} /> Don't use</> : <><Check size={14} /> Use</>}
                    </button>
                  </div>
                );
              })}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
