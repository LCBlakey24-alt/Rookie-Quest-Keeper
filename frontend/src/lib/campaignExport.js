/**
 * Campaign export: the GM's own campaign library as a zip of readable
 * Markdown files plus one JSON file with everything, so a campaign is never
 * locked in. Built in the browser from the same read endpoints the dashboard
 * uses; nothing is written back and nothing is sent anywhere else.
 *
 * Left out on purpose: live table state (initiative, player display, live
 * state), dice history, and the players' own characters and account details,
 * which belong to the players. Join codes, TV codes and tokens are stripped.
 */
import apiClient from '@/lib/apiClient';

export const EXPORT_SECTIONS = [
  { key: 'campaign', label: 'Campaign', path: '', required: true },
  { key: 'setting', label: 'World and setting', path: '/setting' },
  { key: 'world-setting', label: 'World tone', path: '/world-setting' },
  { key: 'environment', label: 'Environment', path: '/environment' },
  { key: 'rules', label: 'Campaign rules', path: '/custom-rules' },
  { key: 'quests', label: 'Quests', path: '/quests' },
  { key: 'story-arcs', label: 'Story arcs', path: '/story-arcs' },
  { key: 'npcs', label: 'NPCs', path: '/npcs' },
  { key: 'locations', label: 'Locations', path: '/locations' },
  { key: 'world', label: 'World builder', path: '/world' },
  { key: 'maps', label: 'Maps', path: '/maps' },
  { key: 'encounters', label: 'Encounters', path: '/combat-scenarios' },
  { key: 'notes', label: 'GM notes', path: '/ingame-notes' },
  { key: 'inventory', label: 'Loot and rewards', path: '/inventory' },
  { key: 'handouts', label: 'Handouts', path: '/handouts' },
  { key: 'powers', label: 'Factions and powers', path: '/gods' },
  { key: 'tables', label: 'Tables and references', path: '/tables' },
  { key: 'timeline', label: 'Timeline', path: '/timeline' },
  { key: 'calendar', label: 'Calendar', path: '/calendar' },
  { key: 'calendar-events', label: 'Calendar events', path: '/calendar-events' },
  { key: 'events', label: 'Campaign events', path: '/events' },
];

const SECRET_KEY = /(token|secret|password|passcode|invite|join_?code|tv_?code|api_?key)/i;
const HIDDEN_KEY = /^(_id|id|campaign_id|owner|owner_id|user_id|created_by|dm_username|__v)$/i;
const TITLE_KEYS = ['name', 'title', 'label', 'heading'];
const LIST_KEYS = ['items', 'results', 'data', 'entries', 'records', 'rules', 'events', 'quests', 'npcs', 'locations', 'maps', 'handouts', 'notes', 'scenarios', 'arcs', 'tables'];

/** A copy of the payload without join codes, TV codes, tokens or passwords. */
export function stripSecrets(value) {
  if (Array.isArray(value)) return value.map(stripSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !SECRET_KEY.test(key))
    .map(([key, entry]) => [key, stripSecrets(entry)]));
}

function listOf(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const key = LIST_KEYS.find((name) => Array.isArray(payload[name]));
    if (key && Object.keys(payload).length <= 3) return payload[key];
  }
  return null;
}

function labelOf(key) {
  const words = String(key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function titleOf(item, fallback) {
  const key = TITLE_KEYS.find((name) => typeof item?.[name] === 'string' && item[name].trim());
  return key ? item[key].trim() : fallback;
}

function isBlank(value) {
  if (value === null || value === undefined || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.keys(value).length === 0;
  return false;
}

function inline(value) {
  if (Array.isArray(value)) {
    return value.map((entry) => (entry && typeof entry === 'object' ? titleOf(entry, '') : String(entry))).filter(Boolean).join(', ');
  }
  if (value && typeof value === 'object') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

function isLongText(value) {
  return typeof value === 'string' && (value.length > 120 || value.includes('\n'));
}

/** One record's fields as Markdown, under a heading of the given depth. */
export function recordToMarkdown(record, depth = 2, fallbackTitle = 'Untitled') {
  if (!record || typeof record !== 'object') return `${'#'.repeat(depth)} ${String(record ?? fallbackTitle)}\n`;
  const title = titleOf(record, fallbackTitle);
  const facts = [];
  const blocks = [];
  Object.entries(record).forEach(([key, value]) => {
    if (TITLE_KEYS.includes(key) && value === title) return;
    if (HIDDEN_KEY.test(key) || /_ids?$/i.test(key) || isBlank(value)) return;
    if (isLongText(value)) {
      blocks.push(`${'#'.repeat(Math.min(depth + 1, 6))} ${labelOf(key)}\n\n${value.trim()}\n`);
      return;
    }
    const text = inline(value);
    if (text) facts.push(`- **${labelOf(key)}:** ${text.replace(/\s+/g, ' ')}`);
  });
  return [`${'#'.repeat(depth)} ${title}\n`, facts.length ? `${facts.join('\n')}\n` : '', ...blocks].filter(Boolean).join('\n');
}

/** A whole section as one Markdown document, or '' when it holds nothing. */
export function sectionToMarkdown(label, payload) {
  if (isBlank(payload)) return '';
  const list = listOf(payload);
  if (list) {
    if (!list.length) return '';
    return `# ${label}\n\n${list.map((item, index) => recordToMarkdown(item, 2, `${label} ${index + 1}`)).join('\n')}`;
  }
  if (typeof payload !== 'object') return `# ${label}\n\n${String(payload)}\n`;
  return recordToMarkdown({ name: label, ...payload }, 1, label);
}

export function slugify(text, fallback = 'campaign') {
  const slug = String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || fallback;
}

// ---- A small zip writer (stored entries, no compression, UTF-8 names). ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Zip bytes for [{ name, text }] entries. */
export function buildZip(files, date = new Date()) {
  const encoder = new TextEncoder();
  const dosTime = ((date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)) & 0xffff;
  const dosDate = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  const locals = [];
  const centrals = [];
  let offset = 0;
  files.forEach(({ name, text }) => {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(8, 0, true);
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    local.setUint16(28, 0, true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);
    central.setUint16(6, 20, true);
    central.setUint16(8, 0x0800, true);
    central.setUint16(10, 0, true);
    central.setUint16(12, dosTime, true);
    central.setUint16(14, dosDate, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, data.length, true);
    central.setUint32(24, data.length, true);
    central.setUint16(28, nameBytes.length, true);
    central.setUint32(42, offset, true);
    locals.push(new Uint8Array(local.buffer), nameBytes, data);
    centrals.push(new Uint8Array(central.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  });
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  parts.forEach((part) => { out.set(part, at); at += part.length; });
  return out;
}

/** The export's files from already-fetched section payloads. */
export function buildCampaignExportFiles(payloads, { exportedAt = new Date(), skipped = [] } = {}) {
  const clean = stripSecrets(payloads);
  const campaignName = titleOf(clean.campaign, 'Campaign');
  const folder = slugify(campaignName);
  const files = [];
  const contents = [];
  EXPORT_SECTIONS.forEach((section) => {
    const markdown = sectionToMarkdown(section.label, clean[section.key]);
    if (!markdown) return;
    const name = `${String(files.length + 1).padStart(2, '0')}-${section.key}.md`;
    files.push({ name: `${folder}/${name}`, text: `${markdown.trim()}\n` });
    contents.push(`- [${section.label}](${name})`);
  });
  const readme = [
    `# ${campaignName}`,
    '',
    `Exported from Rookie Quest Keeper on ${exportedAt.toISOString().slice(0, 10)}.`,
    '',
    'Each Markdown file holds one part of the campaign library. `campaign.json` holds everything in full, for backups or moving to another tool.',
    '',
    '## Contents',
    '',
    ...(contents.length ? contents : ['- (No campaign records yet.)']),
    '',
    'Not included: live table state, dice history, and players\' own characters and account details. Join codes and TV codes are left out.',
    ...(skipped.length ? ['', `Could not be read this time: ${skipped.join(', ')}.`] : []),
    '',
  ].join('\n');
  files.unshift({ name: `${folder}/README.md`, text: readme });
  files.push({
    name: `${folder}/campaign.json`,
    text: `${JSON.stringify({ format: 'rookie-quest-keeper-campaign-export', version: 1, exportedAt: exportedAt.toISOString(), sections: clean }, null, 2)}\n`,
  });
  return { folder, campaignName, files };
}

/** Read the campaign's library sections. Missing sections are skipped, not fatal. */
export async function fetchCampaignExportPayloads(campaignId, { onProgress = () => {} } = {}) {
  const payloads = {};
  const skipped = [];
  for (let index = 0; index < EXPORT_SECTIONS.length; index += 1) {
    const section = EXPORT_SECTIONS[index];
    onProgress({ completed: index, total: EXPORT_SECTIONS.length, label: section.label });
    try {
      const response = await apiClient.get(`/campaigns/${encodeURIComponent(campaignId)}${section.path}`, { timeout: 30000 });
      if (response?.rqkOffline || response?.headers?.['x-rqk-offline-cache'] === '1') throw new Error('offline copy');
      payloads[section.key] = response.data;
    } catch (error) {
      if (section.required) throw error;
      const status = error?.response?.status;
      if (status === 401 || status === 403) throw error;
      if (status !== 404) skipped.push(section.label);
    }
  }
  return { payloads, skipped };
}

/** Fetch, build and download the campaign as a .zip. Returns the file name. */
export async function downloadCampaignExport(campaignId, options = {}) {
  const { payloads, skipped } = await fetchCampaignExportPayloads(campaignId, options);
  const { folder, files } = buildCampaignExportFiles(payloads, { skipped });
  const blob = new Blob([buildZip(files)], { type: 'application/zip' });
  const fileName = `${folder}-${new Date().toISOString().slice(0, 10)}.zip`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { fileName, skipped };
}
