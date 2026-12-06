/**
 * GM notes grouped by the day they were written: a light session log without
 * making "session" a required record. Each day can be copied as a short
 * recap the GM shares however they like. Nothing is generated or saved.
 */
import { splitMentions } from '@/lib/mentions';

function noteDate(note) {
  const raw = String(note?.session_date || note?.created_at || '').trim();
  if (!raw) return null;
  const plain = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const date = plain ? new Date(Number(plain[1]), Number(plain[2]) - 1, Number(plain[3])) : new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayKey(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayLabel(date, locale) {
  return date.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * [{ key, label, notes }] with the newest day first; within a day, notes read
 * in the order they were written. Undated notes come last.
 */
export function groupNotesByDay(notes = [], locale) {
  const days = new Map();
  (Array.isArray(notes) ? notes : []).forEach((note, position) => {
    const date = noteDate(note);
    const key = date ? dayKey(date) : 'undated';
    if (!days.has(key)) days.set(key, { key, label: date ? dayLabel(date, locale) : 'Undated', date, notes: [] });
    days.get(key).notes.push({ note, time: date ? date.getTime() : 0, position });
  });
  return [...days.values()]
    .sort((a, b) => (a.key === 'undated') - (b.key === 'undated') || (b.date?.getTime() || 0) - (a.date?.getTime() || 0))
    .map(({ key, label, notes: entries }) => ({
      key,
      label,
      notes: entries
        .sort((a, b) => a.time - b.time || b.position - a.position)
        .map((entry) => entry.note),
    }));
}

/** A day's notes as plain text, with "@" dropped from linked names. */
export function recapText(day, mentionIndex = []) {
  const lines = day.notes
    .map((note) => splitMentions(String(note?.content || '').trim(), mentionIndex)
      .map((part) => (part.mention ? part.text.slice(1) : part.text)).join(''))
    .filter(Boolean)
    .map((text) => `- ${text.replace(/\n+/g, '\n  ')}`);
  return [`Session notes: ${day.label}`, '', ...lines].join('\n');
}
