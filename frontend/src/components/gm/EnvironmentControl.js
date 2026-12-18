import React, { useEffect, useRef, useState } from 'react';
import { Check, MapPin, Save } from 'lucide-react';
import { isReadOnlyDemo } from '@/preview/previewMode';
import './EnvironmentControl.css';
import ImageUploadPanel from '@/components/ImageUploadPanel';
import apiClient from '@/lib/apiClient';

const DEFAULT_ENVIRONMENT = {
  weather: 'clear',
  lighting: 'daylight',
  mood: 'neutral',
  location: '',
  notes: '',
  background_image: '',
  background_prompt: '',
};

const WEATHER_OPTIONS = [
  { id: 'clear', label: 'Clear' },
  { id: 'rain', label: 'Rain' },
  { id: 'storm', label: 'Storm' },
  { id: 'fog', label: 'Fog' },
  { id: 'snow', label: 'Snow' },
  { id: 'ash', label: 'Ash' },
];

const LIGHTING_OPTIONS = [
  { id: 'daylight', label: 'Daylight' },
  { id: 'dusk', label: 'Dusk' },
  { id: 'night', label: 'Night' },
  { id: 'dark_gloomy', label: 'Dark Gloomy' },
  { id: 'torchlit', label: 'Torchlit' },
];

const MOOD_OPTIONS = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'ominous', label: 'Ominous' },
  { id: 'mysterious', label: 'Mysterious' },
  { id: 'hostile', label: 'Hostile' },
  { id: 'heroic', label: 'Heroic' },
];

export default function EnvironmentControl({ campaignId, onSceneConfirmed }) {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [phase, setPhase] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const active = useRef(false);

  useEffect(() => {
    let cancelled = false;
    active.current = true;
    setPhase(current => current === 'offline' ? 'refreshing' : 'loading');
    apiClient.get(`/campaigns/${campaignId}/environment`).then(response => {
      if (cancelled) return;
      const data = response.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid scene');
      const scene = { ...DEFAULT_ENVIRONMENT, ...data };
      setSaved(scene);
      setDraft(scene);
      if (!response.rqkOffline) onSceneConfirmed?.(scene);
      setPhase(response.rqkOffline ? 'offline' : 'ready');
    }).catch(() => { if (!cancelled) setPhase(current => current === 'refreshing' ? 'offline' : 'load-error'); });
    return () => { cancelled = true; active.current = false; };
  }, [campaignId, attempt, onSceneConfirmed]);

  const retry = () => setAttempt(value => value + 1);
  if (phase === 'loading') return <p role="status">Loading environment…</p>;
  if (phase === 'load-error') return (
    <div className="rqk-environment"><p role="alert">The environment could not load.</p>
      <button type="button" onClick={retry}>Retry</button>
    </div>
  );

  const offline = phase === 'offline' || phase === 'refreshing';
  const demo = isReadOnlyDemo();
  const locked = offline || phase === 'date-changed' || phase === 'saving';
  const forecast = saved.forecast;
  const hasOverride = Boolean(draft.forecast?.overridden);
  const dirty = hasOverride !== Boolean(forecast?.overridden) || Object.keys(DEFAULT_ENVIRONMENT).some(key => draft[key] !== saved[key]);
  const change = patch => {
    setDraft(current => ({ ...current, ...patch }));
    setPhase('ready');
  };
  const save = async event => {
    event.preventDefault();
    if (!dirty || locked || demo) return;
    setPhase('saving');
    try {
      const fields = Object.fromEntries(Object.keys(DEFAULT_ENVIRONMENT).map(key => [key, draft[key]]));
      fields.forecast_date = forecast?.date ?? null;
      if (forecast) {
        if (hasOverride && (!forecast.overridden || draft.weather !== saved.weather)) fields.weather_action = 'override';
        if (!hasOverride && forecast.overridden) fields.weather_action = 'resume';
      }
      const { data } = await apiClient.put(`/campaigns/${campaignId}/environment`, fields);
      if (typeof data?.weather !== 'string') throw new Error('Missing saved scene');
      const scene = { ...DEFAULT_ENVIRONMENT, ...data };
      onSceneConfirmed?.(scene);
      if (!active.current) return;
      setSaved(scene);
      setDraft(scene);
      setPhase('saved');
    } catch (error) {
      if (active.current) setPhase(error?.response?.status === 409 ? 'date-changed' : 'save-error');
    }
  };

  let status = dirty ? 'Unsaved changes' : '';
  if (phase === 'saved') status = 'Environment saved';
  if (phase === 'saving') status = 'Saving…';
  if (demo) status = 'Demo · changes stay in this preview';
  if (offline) status = phase === 'refreshing' ? 'Reconnecting…' : 'Offline copy · reconnect to edit';

  return (
    <form className="rqk-environment" onSubmit={save} aria-label="Campaign environment">
      <div className="rqk-environment__scene">
        <div className="rqk-environment__fields">
          <label>
            <span><MapPin size={16} aria-hidden="true" /> Location</span>
            <input value={draft.location} disabled={locked} placeholder="Forest road, city docks…" onChange={e => change({ location: e.target.value })} />
          </label>
          {forecast && <div className="rqk-environment__forecast">
            <strong>{forecast.day} {forecast.month}, {forecast.year}{forecast.season && ` · ${forecast.season}`}</strong>
            <span>Seasonal forecast: {forecast.weather}. {hasOverride ? 'Manual override for this date.' : 'Changes with the campaign date.'}</span>
            {hasOverride && <button type="button" disabled={locked} onClick={() => change({ weather: forecast.weather, forecast: { ...forecast, overridden: false } })}>Use seasonal forecast</button>}
          </div>}
          <ControlGroup label="Weather" options={WEATHER_OPTIONS} value={draft.weather} disabled={locked} onChange={weather => change(forecast ? { weather, forecast: { ...forecast, overridden: true } } : { weather })} />
          <ControlGroup label="Light" options={LIGHTING_OPTIONS} value={draft.lighting} disabled={locked} onChange={lighting => change({ lighting })} />
          <ControlGroup label="Mood" options={MOOD_OPTIONS} value={draft.mood} disabled={locked} onChange={mood => change({ mood })} />
          <label>
            <span>Player-visible notes</span>
            <textarea rows={3} value={draft.notes} disabled={locked} placeholder="What can the party see, hear or feel?" onChange={e => change({ notes: e.target.value })} />
          </label>
        </div>
        <aside className="rqk-environment__backdrop" aria-label="Scene backdrop">
          <ImageUploadPanel title="Scene backdrop" subtitle="Choose an image for the party’s campaign view." uploadLabel="Choose image" selectedImage={draft.background_image} disabled={locked}
            onSelectImage={background_image => change({ background_image, background_prompt: '' })}
            onClearImage={() => change({ background_image: '', background_prompt: '' })} />
        </aside>
      </div>
      <div className="rqk-environment__footer">
        {phase === 'date-changed' ? <span role="alert">The campaign forecast changed. Your changes could not be saved.</span> : phase === 'save-error'
          ? <span role="alert">The environment could not be saved. Your edits are still here.</span>
          : <span role="status">{status}</span>}
        {phase === 'date-changed' ? <button type="button" onClick={retry}>Reload current environment</button>
          : offline ? <button type="button" onClick={retry} disabled={phase === 'refreshing'}>Retry</button>
          : <button className="rqk-environment__save" type="submit" disabled={locked || demo || !dirty}><Save size={16} aria-hidden="true" />Save environment</button>}
      </div>
    </form>
  );
}

function ControlGroup({ label, options, value, disabled, onChange }) {
  return (
    <fieldset disabled={disabled}>
      <legend>{label}</legend>
      <div className="rqk-environment__options">
        {options.map(option => (
          <label key={option.id} className="rqk-environment__option">
            <input type="radio" name={label} checked={value === option.id} onChange={() => onChange(option.id)} />
            <span>{value === option.id && <Check size={14} aria-hidden="true" />}{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
