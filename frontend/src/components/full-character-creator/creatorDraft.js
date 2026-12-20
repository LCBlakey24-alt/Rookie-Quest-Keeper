import { adultPreferenceId, getAuthToken, sessionSubject } from '@/lib/auth';
import { isLocalPreview, isReadOnlyDemo, PREVIEW_USER } from '@/preview/previewMode';

const record = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));

// Older shared keys have no proof of ownership. Never open, promote, or
// delete them. An unbound session can use the form in memory until sign-in.
function draftKey(id) {
  return id ? 'rqk.creator.v1.' + encodeURIComponent(id) : '';
}

export function clearCreatorDraft() {
  if (isLocalPreview()) return true;
  const key = draftKey(adultPreferenceId(getAuthToken()));
  if (!key) return true;
  try {
    localStorage.removeItem(key);
    return localStorage.getItem(key) === null;
  } catch {
    return false;
  }
}

function readSnapshot(raw, owner) {
  const saved = JSON.parse(raw);
  const draft = saved?.draft;
  if (saved?.owner !== owner || !record(draft) || typeof draft.name !== 'string'
      || !record(draft.scores) || !Number.isInteger(saved.targetLevel)
      || saved.targetLevel < 1 || saved.targetLevel > 20
      || typeof saved.selectedSubclass !== 'string'
      || !record(saved.levelChoices) || !record(saved.detailChoices)) return null;
  for (const name of ['bond', 'flaw', 'ideal', 'personalityTrait', 'characterClass', 'background', 'race', 'subrace', 'edition']) {
    if (name in draft && typeof draft[name] !== 'string') return null;
  }
  for (const name of ['selectedSkills', 'selectedSpells', 'selectedCantrips', 'raceChosenSkills', 'raceChosenLanguages', 'backgroundChosenLanguages']) {
    if (name in draft && (!Array.isArray(draft[name]) || !draft[name].every(item => typeof item === 'string'))) return null;
  }
  for (const name of ['spells', 'warlock', 'classSpecific']) {
    if (name in saved.detailChoices && !record(saved.detailChoices[name])) return null;
  }
  return saved;
}

export function openCreatorDraft({ editMode = false } = {}) {
  const preview = isLocalPreview();
  const demo = isReadOnlyDemo();
  const token = preview ? null : getAuthToken();
  const username = preview ? PREVIEW_USER : sessionSubject(token);
  const owner = adultPreferenceId(token);
  const key = editMode ? '' : draftKey(owner);
  const current = () => {
    if (preview) return isLocalPreview() && demo === isReadOnlyDemo();
    if (isLocalPreview()) return false;
    const active = getAuthToken();
    return Boolean(token && username && sessionSubject(active) === username
      && (owner ? adultPreferenceId(active) === owner : active === token));
  };

  let previous = null;
  let readable = false;
  let initial = {};
  let status = 'temporary';
  let finished = false;
  if (key) {
    try {
      previous = localStorage.getItem(key);
      readable = true;
      if (previous !== null) {
        status = 'conflict';
        const saved = readSnapshot(previous, owner);
        if (saved) {
          initial = saved;
          status = 'saved';
        }
      }
    } catch {
      // Unreadable JSON and storage failures must not replace another draft.
    }
  }

  // Detect newer work or a completed save in a second tab. Only remove the
  // exact snapshot this editor last read or wrote.
  function commit(next) {
    if (!current() || finished) return 'changed';
    if (!readable) return 'temporary';
    if (status === 'conflict') return status;
    try {
      if (localStorage.getItem(key) !== previous) return 'conflict';
      const value = next ? JSON.stringify({ ...next, owner }) : null;
      if (value !== previous) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
        if (localStorage.getItem(key) !== value) return 'conflict';
        previous = value;
      }
      return 'saved';
    } catch {
      return 'temporary';
    }
  }

  return {
    initial, status, username, preview, current,
    canSubmit: () => !demo && !finished && current(),
    write(snapshot) {
      status = commit(snapshot);
      return status;
    },
    finish() {
      const cleared = key ? commit(null) === 'saved' : current();
      finished = true;
      return cleared;
    },
  };
}

// The live creation endpoint returns 201 and the stored character.
// PATCH and the isolated, editable preview return the record directly.
export function savedCharacterId(session, response, payload, editingId = '') {
  if (!session.canSubmit() || response?.rqkOffline || response?.rqkQueued) return '';
  const liveCreate = !editingId && !session.preview;
  if (response?.status !== (liveCreate ? 201 : 200)) return '';
  const data = response.data;
  const saved = liveCreate ? data?.character : data;
  const id = saved?.id;
  if (typeof id !== 'string' || !id.trim() || id === '.' || id === '..' || /[/?#]/.test(id)
      || (editingId && id !== editingId)
      || (liveCreate && (data?.success !== true || data?.character_id !== id))
      || saved.user_id !== session.username || saved.name !== payload.name
      || Number(saved.level) !== Number(payload.level)) return '';
  return id;
}
