import React, { useMemo, useState } from 'react';
import { Check, Loader, Sparkles, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { rookFormContext } from '@/privacy/rookFormContext';

const MAX_PROMPT_LENGTH = 2000;

const panelStyle = {
  border: '1px solid var(--rq-border-default, #3A3A3A)',
  borderRadius: 'var(--rq-radius-sm, 4px)',
  background: 'var(--rq-bg-panel, #242424)',
  padding: 12,
};

const inputStyle = {
  width: '100%',
  minHeight: 64,
  resize: 'vertical',
  border: '1px solid var(--rq-border-default, #3A3A3A)',
  borderRadius: 'var(--rq-radius-sm, 4px)',
  background: 'var(--rq-bg-input, #1F1F1F)',
  color: 'var(--rq-text-primary, #FFFFFF)',
  padding: 10,
  fontSize: 13,
};

// Colours come from the theme, which paints every button in this app; the
// panel sets layout, the fine resting edge and the disabled cue.
const buttonStyle = (disabled) => ({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 6,
  minHeight: 44,
  border: '1px solid var(--guild-edge, rgba(255, 255, 255, 0.24))',
  borderRadius: 'var(--rq-radius-sm, 8px)',
  padding: '8px 12px',
  fontWeight: 800,
  fontSize: 12,
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.65 : 1,
});

const FILL_EMPTY_PROMPT = 'Suggest values for the empty boxes that fit what is already filled in.';

export function isBlankValue(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

function coerceValue(value) {
  if (Array.isArray(value)) return value.join(', ');
  if (value && typeof value === 'object') return JSON.stringify(value, null, 2);
  return value ?? '';
}

export default function RookFormFillPanel({
  title = 'Ask Rook to fill these boxes',
  helperText = 'Describe what you want, review the suggestions, then import only the fields you want.',
  section,
  campaignId = '',
  fields = [],
  currentValues = {},
  onApply,
  placeholder = 'Example: Make this a suspicious dockside informant with a clue for tonight...',
}) {
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [summary, setSummary] = useState('');
  const [suggestions, setSuggestions] = useState({});

  const fieldMap = useMemo(() => Object.fromEntries(fields.map(field => [field.name, field])), [fields]);
  const emptyFields = fields.filter(field => field.name && isBlankValue(currentValues?.[field.name]));
  const suggestionEntries = Object.entries(suggestions).filter(([key]) => fieldMap[key]);
  const isFilled = (key) => !isBlankValue(currentValues?.[key]);
  const suggestionsForEmpty = Object.fromEntries(suggestionEntries.filter(([key]) => !isFilled(key)));
  const anyWouldReplace = suggestionEntries.some(([key]) => isFilled(key));

  const requestDraft = async ({ onlyEmpty }) => {
    const trimmedPrompt = prompt.trim();
    if (!onlyEmpty && !trimmedPrompt) {
      toast.error('Tell Rook what you want help creating first');
      return;
    }
    if (trimmedPrompt.length > MAX_PROMPT_LENGTH) {
      toast.error(`Keep the request under ${MAX_PROMPT_LENGTH} characters so Rook can respond reliably.`);
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.post('/rook/form-fill', {
        section,
        prompt: trimmedPrompt || FILL_EMPTY_PROMPT,
        campaign_id: campaignId,
        fields: onlyEmpty ? emptyFields : fields,
        current_values: rookFormContext(currentValues, fields.map(field => field.name)),
        only_empty: Boolean(onlyEmpty),
      });
      const drafted = res.data?.suggestions || {};
      setSuggestions(drafted);
      setSummary(res.data?.summary || 'Rook drafted importable suggestions.');
      if (Object.keys(drafted).length === 0) {
        toast.info('Rook did not find anything useful to add. Try describing what you want.');
      } else {
        toast.success('Rook drafted suggestions to review');
      }
    } catch (error) {
      toast.error(error?.formattedDetail || error?.response?.data?.detail || 'Rook could not draft suggestions right now');
    } finally {
      setLoading(false);
    }
  };

  const applyFields = (patch) => {
    if (!patch || Object.keys(patch).length === 0) return;
    onApply?.(patch);
    setSuggestions(prev => Object.fromEntries(Object.entries(prev).filter(([key]) => !(key in patch))));
    toast.success('Added to the form. Nothing is saved until you press Save.');
  };

  return (
    <section style={panelStyle} data-testid="rook-form-fill-panel">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
        <Sparkles size={15} color="var(--guild-hi, #F5AD6B)" aria-hidden="true" />
        <strong style={{ color: 'var(--rq-text-primary, #FFFFFF)', fontSize: 13 }}>{title}</strong>
      </div>
      <p style={{ margin: '0 0 10px', color: 'var(--rq-text-secondary, #D6D6D6)', fontSize: 12, lineHeight: 1.45 }}>{helperText}</p>
      {section === 'gm_handout' && (
        <p style={{ margin: '0 0 10px', fontSize: 12 }}>
          Rook can use your prompt, title, category, handout text and campaign context. Attachments stay out of this request.
        </p>
      )}
      <textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        placeholder={placeholder}
        style={inputStyle}
        maxLength={MAX_PROMPT_LENGTH + 250}
        data-testid="rook-form-fill-prompt"
        aria-label="What should Rook aim for? (optional for filling empty boxes)"
      />
      <div style={{ marginTop: 4, color: 'var(--rq-text-muted, #A8A8A8)', fontSize: 11 }}>
        Optional when filling empty boxes · {prompt.trim().length}/{MAX_PROMPT_LENGTH}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <button
          type="button"
          onClick={() => requestDraft({ onlyEmpty: true })}
          disabled={loading || emptyFields.length === 0}
          style={buttonStyle(loading || emptyFields.length === 0)}
          data-testid="rook-form-fill-empty"
        >
          {loading ? <Loader size={14} className="animate-spin" /> : <Wand2 size={14} />}
          {emptyFields.length === 0
            ? 'Every box is filled'
            : `Fill ${emptyFields.length} empty ${emptyFields.length === 1 ? 'box' : 'boxes'}`}
        </button>
        <button
          type="button"
          onClick={() => requestDraft({ onlyEmpty: false })}
          disabled={loading || !prompt.trim()}
          style={buttonStyle(loading || !prompt.trim())}
          data-testid="rook-form-fill-generate"
        >
          <Sparkles size={14} /> Draft from my request
        </button>
      </div>
      {loading && <p role="status" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--rq-text-secondary, #D6D6D6)' }}>Rook is drafting…</p>}

      {suggestionEntries.length > 0 && (
        <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
          {summary && <p style={{ margin: 0, color: 'var(--rq-text-secondary, #D6D6D6)', fontSize: 12 }}>{summary}</p>}
          {suggestionEntries.map(([key, value]) => (
            <div key={key} data-testid={`rook-suggestion-${key}`} style={{ border: '1px solid var(--rq-border-default, #3A3A3A)', borderRadius: 4, padding: 8, background: 'var(--rq-bg-elevated, #323232)' }}>
              <div style={{ color: 'var(--guild-hi, #F5AD6B)', fontSize: 11, fontWeight: 900, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 4 }}>
                {fieldMap[key]?.label || key}
                <span style={{ color: 'var(--rq-text-muted, #A8A8A8)', fontWeight: 700, textTransform: 'none', letterSpacing: 0, marginLeft: 6 }}>
                  {isFilled(key) ? 'Rook draft · would replace your text' : 'Rook draft'}
                </span>
              </div>
              <div style={{ color: 'var(--rq-text-primary, #FFFFFF)', whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.45, marginBottom: 8 }}>{coerceValue(value)}</div>
              <button type="button" onClick={() => applyFields({ [key]: value })} style={buttonStyle(false)}>
                <Check size={13} /> {isFilled(key) ? 'Replace my text' : 'Use this'}
              </button>
            </div>
          ))}
          {Object.keys(suggestionsForEmpty).length > 0 && (
            <button type="button" onClick={() => applyFields(suggestionsForEmpty)} style={buttonStyle(false)} data-testid="rook-form-fill-apply-all">
              <Check size={14} /> {anyWouldReplace ? 'Use all for empty boxes' : 'Use all suggestions'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
