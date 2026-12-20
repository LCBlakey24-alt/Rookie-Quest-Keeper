import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Copy, Dice6, Plus, RefreshCw, Save, Search, Send, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import apiClient from '@/lib/apiClient';
import { GM_REFERENCE_PACK_TABLES_BY_EDITION } from '@/data/gmReferenceTablesByEdition';
import DiceRollFlicker from '@/components/DiceRollFlicker';
import { dieForTable, parseRollTableDie, parseRollTableRange, resolveRollTableResult } from '@/data/rollTableRules';
import { tableDraftStore, validTable } from './tableDrafts';
import { campaignOwner, useCampaignOwner } from './campaignOwner';
import { isOfflineResponse } from '@/lib/liveDisplayBus';
import useDisplaySend from './useDisplaySend';

const fontStack = 'var(--rq-body-font, Manrope, Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif)';
const theme = {
  bg: 'var(--rq-bg-main)',
  panel: 'var(--rq-bg-panel)',
  card: 'var(--rq-card)',
  line: 'var(--rq-border-default)',
  lineStrong: 'var(--rq-border-strong)',
  pink: 'var(--rq-accent-primary)',
  blue: 'var(--rq-secondary)',
  red: 'var(--rq-accent-primary)',
  text: 'var(--rq-text-primary)',
  soft: 'var(--rq-text-primary)',
  muted: 'var(--rq-text-primary)',
};

const CATEGORY_OPTIONS = [
  ['general', 'General'],
  ['travel', 'Travel'],
  ['fate', 'Fate'],
  ['encounter', 'Encounter'],
  ['weapons', 'Weapons'],
  ['armour', 'Armour'],
  ['potions', 'Potions'],
  ['prices', 'Costs & Shops'],
  ['npc', 'NPCs'],
  ['lore', 'Lore'],
  ['rules', 'Rules Reference'],
];

const EDITION_FILTERS = [
  ['all', 'All'],
  ['2014', '2014'],
  ['2024', '2024'],
  ['campaign', 'Campaign'],
  ['starter', 'Starter'],
];

const CORE_STARTER_TABLES = [
  {
    id: 'travel-d20',
    name: 'Travel Results',
    category: 'travel',
    description: 'Roll when the party travels and you need a quick prompt for how the journey goes.',
    die: 'd20',
    rollable: true,
    entries: [
      { range: '1', text: 'A hard complication: danger, delay, injury, lost supplies, or a hostile encounter.' },
      { range: '2', text: 'The route is worse than expected. Travel takes longer and the party is tired or exposed.' },
      { range: '3', text: 'Bad weather, broken ground, or poor visibility makes the journey miserable.' },
      { range: '4', text: 'The party spots signs of a threat before it spots them. They can avoid it or prepare.' },
      { range: '5', text: 'A minor obstacle blocks the path: fallen tree, broken bridge, flooded road, or locked gate.' },
      { range: '6', text: 'They meet nervous travellers with a warning, rumour, or request.' },
      { range: '7', text: 'The journey is slow but safe. Add a small mood detail from the landscape.' },
      { range: '8', text: 'A useful landmark confirms they are going the right way.' },
      { range: '9', text: 'They find signs of recent activity: tracks, campfire, dropped item, blood, or strange markings.' },
      { range: '10', text: 'Quiet travel. Ask one character what they are thinking about on the road.' },
      { range: '11', text: 'A calm moment: good food, clear skies, a pretty view, or a rare chance to talk.' },
      { range: '12', text: 'They make better time than expected. Give them a small advantage before arrival.' },
      { range: '13', text: 'A helpful stranger, guide, animal, or local points them toward something useful.' },
      { range: '14', text: 'They discover a small optional scene: shrine, ruin, hidden path, camp, or old battlefield.' },
      { range: '15', text: 'A clue about the next location appears before they arrive.' },
      { range: '16', text: 'They find useful supplies, safe shelter, or a shortcut.' },
      { range: '17', text: 'A friendly encounter offers trade, information, healing, or transport.' },
      { range: '18', text: 'They arrive early or from an unexpected angle. Reward clever planning or good navigation.' },
      { range: '19', text: 'A strong positive twist: rare clue, ally, valuable find, or major shortcut.' },
      { range: '20', text: 'Best possible travel beat: safe arrival plus a reward, secret, advantage, or cinematic moment.' },
    ],
  },
  {
    id: 'fate-quirks-d20',
    name: 'Quirks of Fate — Quick d20',
    category: 'fate',
    description: 'A faster d20 Fate table for a quick Opian-style nudge. The full d100 table is also included in the reference pack.',
    die: 'd20',
    rollable: true,
    entries: [
      { range: '1', text: 'A bad omen appears: broken mirror, black feather, blood-red moon, cracked symbol, or cold wind.' },
      { range: '2', text: 'Someone repeats a phrase the party heard earlier, but they should not know it.' },
      { range: '3', text: 'A small object falls, breaks, or rolls toward the next clue.' },
      { range: '4', text: 'A stranger mistakes one character for someone from a prophecy, debt, or old story.' },
      { range: '5', text: 'The same symbol appears in three places within a few minutes.' },
      { range: '6', text: 'A lucky near-miss saves someone from harm but creates a new problem.' },
      { range: '7', text: 'A dream, memory, or déjà vu gives one character a warning.' },
      { range: '8', text: 'An ordinary choice suddenly feels heavy, as if something is watching.' },
      { range: '9', text: 'An NPC says exactly the wrong thing at exactly the right time.' },
      { range: '10', text: 'Nothing dramatic happens, but the silence feels meaningful.' },
      { range: '11', text: 'A small coincidence helps the party notice a hidden detail.' },
      { range: '12', text: 'A failed plan leaves behind one useful advantage.' },
      { range: '13', text: 'A lost item, name, or memory briefly resurfaces.' },
      { range: '14', text: 'Someone gets a chance to undo a tiny mistake, but not without cost.' },
      { range: '15', text: 'A clue arrives through chance: spilled ink, shuffled cards, birds taking flight, or dice landing oddly.' },
      { range: '16', text: 'A future danger reveals its shape through an omen.' },
      { range: '17', text: 'An ally appears earlier than expected, or an enemy arrives too late.' },
      { range: '18', text: 'A character’s bond, flaw, or past becomes immediately relevant.' },
      { range: '19', text: 'A strong twist of luck gives the party a useful opening.' },
      { range: '20', text: 'Fate intervenes clearly: prophecy beat, impossible coincidence, divine nudge, or major reveal.' },
    ],
  },
  {
    id: 'random-encounter-d20',
    name: 'Random Encounter',
    category: 'encounter',
    description: 'Roll when you need something to happen now without derailing the session.',
    die: 'd20',
    rollable: true,
    entries: [
      { range: '1', text: 'Hard combat encounter. The danger is immediate and already moving.' },
      { range: '2', text: 'Ambush signs. The party can spot the danger if they pay attention.' },
      { range: '3', text: 'A wounded creature or NPC is fleeing something worse.' },
      { range: '4', text: 'A patrol, guards, scouts, or hunters block the way.' },
      { range: '5', text: 'A territorial beast warns the party before attacking.' },
      { range: '6', text: 'A suspicious stranger wants to trade information.' },
      { range: '7', text: 'Environmental hazard: unstable ground, fire, flood, fog, magical surge, or falling debris.' },
      { range: '8', text: 'A lost traveller, child, animal, or messenger needs help.' },
      { range: '9', text: 'The party finds evidence of a nearby threat.' },
      { range: '10', text: 'A social encounter: merchant, pilgrim, rival, performer, guide, or noble.' },
      { range: '11', text: 'Strange tracks, symbols, lights, sounds, or dreams point toward hidden lore.' },
      { range: '12', text: 'A choice appears: safe slow path or risky fast path.' },
      { range: '13', text: 'A useful discovery: supplies, shelter, map scrap, old cache, or healing herbs.' },
      { range: '14', text: 'A faction agent, spy, cultist, courier, or informant crosses paths with the party.' },
      { range: '15', text: 'A roleplay scene tied to one character’s fear, flaw, bond, or backstory.' },
      { range: '16', text: 'A puzzle-like obstacle that rewards creativity over combat.' },
      { range: '17', text: 'A friendly NPC offers help, but wants something small in return.' },
      { range: '18', text: 'A rare sight or omen gives a clue about the wider campaign.' },
      { range: '19', text: 'A strong opportunity: shortcut, treasure lead, ally, or tactical advantage.' },
      { range: '20', text: 'Major twist encounter: recurring villain, powerful ally, prophecy beat, or campaign clue.' },
    ],
  },
];

function normaliseDash(value) {
  return String(value || '').replace(/–/g, '-');
}

function rangeMin(range) {
  const match = normaliseDash(range).match(/\d+/);
  return match ? Number(match[0]) : 1;
}

function normaliseEntries(entries) {
  return (entries || [])
    .map((entry, index) => {
      const range = Array.isArray(entry) ? entry[0] : entry?.range ?? entry?.roll ?? index + 1;
      const text = Array.isArray(entry) ? entry[1] : entry?.text ?? entry?.result ?? entry?.description ?? '';
      return { ...entry, range: String(range || index + 1).trim(), text: String(text || '').trim() };
    })
    .filter(entry => entry.text || entry.cells)
    .sort((a, b) => rangeMin(a.range) - rangeMin(b.range));
}

function columnsForTable(table, entries = []) {
  const explicit = Array.isArray(table?.columns) ? table.columns.filter(Boolean) : [];
  if (explicit.length) return explicit;
  const firstCells = entries.find(entry => entry?.cells && Object.keys(entry.cells).length)?.cells;
  return firstCells ? Object.keys(firstCells) : [];
}

function isRollableTable(table) {
  if (!table || table.rollable === false) return false;
  if (!parseRollTableDie(table.die)) return false;
  const entries = normaliseEntries(table.entries);
  return entries.length > 0 && entries.every(entry => parseRollTableRange(entry.range));
}

function makeTextFromCells(columns, cells) {
  return columns.slice(1).map(column => `${column}: ${cells[column] || '—'}`).join(' | ');
}

function entrySearchText(entry) {
  return `${entry.range || ''} ${entry.text || ''} ${Object.entries(entry.cells || {}).flatMap(([key, value]) => [key, value]).join(' ')}`.toLowerCase();
}

function tableSearchText(table) {
  const entries = normaliseEntries(table?.entries || []);
  return `${table?.name || ''} ${table?.category || ''} ${table?.description || ''} ${table?.editionLabel || ''} ${table?.source || ''} ${entries.map(entrySearchText).join(' ')}`.toLowerCase();
}

function parseSimpleRows(rawText) {
  return rawText
    .split('\n')
    .map((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return null;
      const explicit = trimmed.match(/^(\d+(?:\s*[–-]\s*\d+)?)\s*[:.)-]\s*(.+)$/);
      if (explicit) return { range: explicit[1].replace(/\s/g, ''), text: explicit[2].trim() };
      return { range: String(index + 1), text: trimmed };
    })
    .filter(Boolean)
    .slice(0, 200);
}

function parseEditableTableText(rawText) {
  const lines = String(rawText || '').split('\n').map(line => line.trim()).filter(Boolean);
  const firstPipeLine = lines.findIndex(line => line.includes('|'));
  if (firstPipeLine >= 0) {
    const columns = lines[firstPipeLine].split('|').map(part => part.trim()).filter(Boolean);
    const rows = lines.slice(firstPipeLine + 1).filter(line => line.includes('|'));
    if (columns.length > 1 && rows.length) {
      const entries = rows.map((line, index) => {
        const row = line.split('|').map(part => part.trim());
        const cells = columns.reduce((acc, column, colIndex) => {
          acc[column] = row[colIndex] || '—';
          return acc;
        }, {});
        return {
          range: row[0] || String(index + 1),
          text: makeTextFromCells(columns, cells),
          cells,
        };
      }).slice(0, 200);
      return { columns, entries };
    }
  }
  return { columns: [], entries: parseSimpleRows(rawText) };
}

function inferCategoryFromName(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.includes('weapon') || lower.includes('ammunition')) return 'weapons';
  if (lower.includes('armour') || lower.includes('armor')) return 'armour';
  if (lower.includes('potion') || lower.includes('poison') || lower.includes('herb')) return 'potions';
  if (lower.includes('cost') || lower.includes('value') || lower.includes('expense') || lower.includes('service') || lower.includes('food') || lower.includes('mount')) return 'prices';
  if (lower.includes('travel') || lower.includes('watch') || lower.includes('rest')) return 'travel';
  if (lower.includes('quirk') || lower.includes('fate') || lower.includes('opian')) return 'fate';
  if (lower.includes('combat') || lower.includes('action') || lower.includes('reaction') || lower.includes('cover') || lower.includes('condition') || lower.includes('damage') || lower.includes('death')) return 'rules';
  return 'general';
}

function bulkSections(rawText) {
  return String(rawText || '').replace(/\r/g, '').trim()
    .split(/\n\s*---+\s*\n/g)
    .flatMap(section => section.split(/(?=^Table Name:)/gim))
    .map(section => section.trim()).filter(Boolean);
}

function parseBulkTables(rawText) {
  return bulkSections(rawText).map(section => {
    const lines = section.split('\n').map(line => line.trim()).filter(Boolean);
    if (!lines.length) return null;
    const nameLine = lines.find(line => /^Table Name:/i.test(line));
    const categoryLine = lines.find(line => /^Category:/i.test(line));
    const name = nameLine ? nameLine.replace(/^Table Name:\s*/i, '').trim() : lines[0].replace(/#+/g, '').trim();
    const category = categoryLine ? categoryLine.replace(/^Category:\s*/i, '').trim().toLowerCase() : inferCategoryFromName(name);
    const bodyLines = lines.filter((line, index) => {
      if (nameLine && /^Table Name:/i.test(line)) return false;
      if (categoryLine && /^Category:/i.test(line)) return false;
      if (!nameLine && index === 0) return false;
      return true;
    });
    const { columns, entries } = parseEditableTableText(bodyLines.join('\n'));
    if (!name || entries.length < 1) return null;
    return {
      name,
      category: category || 'general',
      description: 'Imported campaign table',
      die: dieForTable(entries),
      columns,
      entries,
      source: 'campaign',
      is_player_safe: false,
    };
  }).filter(Boolean);
}

function entriesToEditableText(table) {
  const entries = normaliseEntries(table?.entries || []);
  const columns = columnsForTable(table, entries);
  if (columns.length > 1 && entries.some(entry => entry.cells)) {
    return [
      columns.join(' | '),
      ...entries.map(entry => columns.map((column, index) => entry.cells?.[column] ?? (index === 0 ? entry.range : '')).join(' | ')),
    ].join('\n');
  }
  return entries.map(entry => `${entry.range}: ${entry.text}`).join('\n');
}

function tablePayloadFromForm({ name, category, description, lines, original, matchRows }) {
  const { columns, entries } = parseEditableTableText(lines);
  return {
    name: name.trim(),
    category,
    description: description.trim() || 'Custom campaign table',
    die: dieForTable(entries, matchRows ? '' : original?.die),
    columns,
    entries,
    // Editing rows must not change a table's source or its audience.
    ...(!original && { source: 'campaign', is_player_safe: false }),
  };
}

function tablePayloadFromExisting(table) {
  const entries = normaliseEntries(table.entries);
  const columns = columnsForTable(table, entries);
  return {
    name: cleanCopyName(table.name),
    category: table.category || 'general',
    description: table.description || 'Copied campaign reference table',
    die: dieForTable(entries, table.die),
    columns,
    entries,
    source: 'campaign',
    is_player_safe: false,
  };
}

function rowCopyText(table, entry) {
  return `${table.name} — ${entry.range}: ${entry.text}`;
}

function copyText(text) {
  navigator.clipboard?.writeText(text).then(() => toast.success('Copied')).catch(() => toast.info(text));
}

function categoryLabel(category) {
  return CATEGORY_OPTIONS.find(([value]) => value === category)?.[1] || 'General';
}

function sourceLabel(table) {
  if (table?.editionLabel) return table.editionLabel;
  if (String(table?.source || '').startsWith('gm-reference-pack')) return 'GM Reference Pack';
  if (table?.locked) return 'Starter table';
  if (table?.localOnly) return 'Local only';
  return 'Campaign table';
}

function matchesEditionFilter(table, filter) {
  if (filter === 'all') return true;
  if (filter === '2014' || filter === '2024') return table?.edition === filter;
  if (filter === 'campaign') return !table?.locked;
  if (filter === 'starter') return table?.source === 'starter';
  return true;
}

function cleanCopyName(name) {
  return String(name || '').replace(/^\d{4}\s+—\s+/, '').trim();
}

function RowActions({ onCopy, onSend, allowDisplay, sendDisabled }) {
  return (
    <span style={rowActionStyle}>
      <button type="button" onClick={onCopy} style={rowActionButtonStyle}><Copy size={12} /> Copy</button>
      {allowDisplay && <button type="button" onClick={onSend} title="Show this row on Player Display" disabled={sendDisabled} style={rowActionButtonStyle}><Send size={12} /> TV</button>}
    </span>
  );
}

function StructuredEntries({ table, entries, activeIsRollable, allowDisplay, sendDisabled, onCopyRow, onSendRow }) {
  const columns = columnsForTable(table, entries);
  const canRenderColumns = columns.length > 1 && entries.some(entry => entry?.cells);
  if (!canRenderColumns) {
    return (
      <div style={entriesListStyle}>
        {entries.map((entry, index) => (
          <article key={`${entry.range}-${index}`} style={entryRowStyle}>
            <strong style={rangeStyle}>{entry.range}</strong>
            <span style={rowTextStyle}>{entry.text}</span>
            <RowActions allowDisplay={allowDisplay} sendDisabled={sendDisabled} onCopy={() => onCopyRow(entry)} onSend={() => onSendRow(entry)} />
          </article>
        ))}
      </div>
    );
  }
  return (
    <div style={structuredTableWrapStyle}>
      <table style={structuredTableStyle}>
        <thead><tr>{columns.map(column => <th key={column} style={tableHeaderCellStyle}>{column}</th>)}<th style={tableHeaderCellStyle}>Actions</th></tr></thead>
        <tbody>
          {entries.map((entry, index) => (
            <tr key={`${entry.range}-${index}`}>
              {columns.map((column, columnIndex) => <td key={column} style={columnIndex === 0 ? tableFirstCellStyle : tableCellStyle}>{entry.cells?.[column] ?? (columnIndex === 0 ? entry.range : '—')}</td>)}
              <td style={tableCellStyle}><RowActions allowDisplay={allowDisplay} sendDisabled={sendDisabled} onCopy={() => onCopyRow(entry)} onSend={() => onSendRow(entry)} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {activeIsRollable && <p style={mutedTextStyle}>Rollable table: first column is used as the roll range.</p>}
    </div>
  );
}

const deniesAccess = error => [401, 403, 404].includes(error?.response?.status);

export default function LiveRollTablesPanel(props) {
  const owner = useCampaignOwner();
  if (!owner || !props.campaignId) return <p role="alert">Open a signed-in campaign to manage tables.</p>;
  return <CampaignTables key={JSON.stringify([owner, props.campaignId])} {...props} owner={owner} />;
}

function CampaignTables({ owner, campaignId, heading = 'Tables', subheading = 'Use travel, fate, random encounters, rules references, equipment costs, weapons, potions, or your own campaign tables.', ...props }) {
  const store = useMemo(() => tableDraftStore(owner, campaignId), [owner, campaignId]);
  const [serverTables, setServerTables] = useState([]);
  const [device, setDevice] = useState({ drafts: [] });
  const [access, setAccess] = useState(store.denied ? 'denied' : 'loading');
  const [loadingTables, setLoadingTables] = useState(false);
  const [writing, setWriting] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);
  const hasSnapshot = useRef(false);
  const readId = useRef(0);
  const config = useMemo(() => ({ rqkExpectedAuthScope: owner.toLowerCase() }), [owner]);
  const base = '/campaigns/' + encodeURIComponent(campaignId) + '/tables';
  const current = useCallback(() => mounted.current && campaignOwner() === owner, [owner]);
  const refused = useCallback(() => {
    store.setDenied(true);
    hasSnapshot.current = false;
    setServerTables([]);
    setDevice({ drafts: [] });
    setAccess('denied');
  }, [store]);
  const fetchTables = useCallback(async () => {
    if (!current() || busy.current) return;
    const id = ++readId.current;
    const active = () => id === readId.current && current();
    setLoadingTables(true);
    try {
      const response = await apiClient.get(base, config);
      if (!active()) return;
      const cached = isOfflineResponse(response);
      if (cached && store.denied) return;
      if (!Array.isArray(response?.data) || response.data.some(row => !validTable(row) || row.campaign_id !== campaignId)) {
        throw new Error('Invalid campaign tables');
      }
      if (!cached || !hasSnapshot.current) {
        if (!cached) store.setDenied(false);
        setServerTables(response.data.map(row => ({ ...row, localOnly: false })));
        hasSnapshot.current = true;
      }
      setDevice(store.read(!cached));
      setAccess(cached ? 'offline' : 'ready');
    } catch (error) {
      if (!active()) return;
      if (deniesAccess(error)) refused();
      else if (!store.denied) {
        setDevice(store.read(false));
        setAccess(hasSnapshot.current ? 'offline' : 'unavailable');
      }
    } finally {
      if (active()) setLoadingTables(false);
    }
  }, [base, campaignId, config, current, refused, store]);

  useEffect(() => {
    mounted.current = true;
    fetchTables();
    return () => { mounted.current = false; readId.current += 1; };
  }, [fetchTables]);

  function saveDrafts(drafts, imported) {
    if (!current()) return false;
    if (!store.save(drafts, imported)) {
      toast.error('Could not save on this device. Check storage and refresh before retrying.');
      return false;
    }
    setDevice(previous => ({ ...previous, drafts, legacy: imported ? [] : previous.legacy }));
    return true;
  }

  function recover() {
    if (!device.legacy?.length || access !== 'ready' || loadingTables || busy.current || !current()) return;
    if (saveDrafts([...device.drafts, ...device.legacy], device.legacy)) toast.success('Earlier drafts recovered on this device');
  }

  async function write(action) {
    if (!current() || busy.current || loadingTables || store.denied || owner === 'demo') return;
    busy.current = true;
    setWriting(true);
    try { await action(); }
    catch (error) {
      if (!current()) return;
      if (deniesAccess(error)) refused();
      else toast.error(error?.formattedDetail || 'Campaign save unconfirmed. Check your tables before retrying.');
    } finally {
      busy.current = false;
      if (current()) setWriting(false);
    }
  }

  const remote = async (payload, id) => {
    if (!current()) throw new Error('Session changed');
    const response = id ? await apiClient.put(base + '/' + encodeURIComponent(id), payload, config)
      : await apiClient.post(base, payload, config);
    const saved = response?.data;
    if (!current() || isOfflineResponse(response) || !validTable(saved) || saved.campaign_id !== campaignId || (id && saved.id !== id)) {
      throw Object.assign(new Error('Unconfirmed save'), { unconfirmed: true });
    }
    const record = { ...saved, localOnly: false };
    setServerTables(previous => [record, ...previous.filter(table => table.id !== record.id)]);
    return saved;
  };

  async function remove(target) {
    if (target.localOnly) return saveDrafts(device.drafts.filter(row => row.id !== target.id));
    const result = await apiClient.delete(base + '/' + encodeURIComponent(target.id), config);
    if (!current()) return false;
    if (isOfflineResponse(result) || !result?.data?.message) throw new Error('Unconfirmed deletion');
    setServerTables(previous => previous.filter(row => row.id !== target.id));
    return true;
  }

  const ready = access === 'ready';
  const status = {
    loading: 'Checking campaign tables…',
    ready: owner === 'demo' ? 'Read-only demo' : owner === 'preview' ? 'Preview tables' : 'Campaign tables',
    denied: 'Campaign access unavailable. Sign in as the GM or refresh to try again.',
    offline: 'Could not refresh. Showing the last confirmed campaign tables.',
    unavailable: 'Could not load campaign tables. Refresh to try again.',
  }[access];
  return (
    <section style={shellStyle} data-testid="live-roll-tables-panel">
      <header style={headerStyle}>
        <div style={{ minWidth: 0 }}><p style={eyebrowStyle}>Campaign reference</p><h3 style={titleStyle}>{heading}</h3><p style={subtitleStyle}>{subheading}</p></div>
        <button type="button" onClick={fetchTables} disabled={loadingTables || writing} style={secondaryButtonStyle}><RefreshCw size={15} /> Refresh</button>
      </header>
      <div role={access === 'denied' ? 'alert' : 'status'} style={statusStyle(ready)}>
        <strong>{loadingTables && access !== 'loading' ? 'Refreshing tables…' : status}</strong>
        {device.drafts.length > 0 && <span>{device.drafts.length} on this device only. Check the campaign before adding copies.</span>}
        {device.warning && <span>{device.warning}</span>}
        {ready && device.legacy?.length > 0 && <>
          <span>Earlier drafts for this campaign have no account label. Recover only your own drafts on this device.</span>
          <button type="button" disabled={writing || loadingTables} style={secondaryButtonStyle} onClick={recover}>Recover earlier drafts</button>
        </>}
      </div>
      {access !== 'denied' && (
        <RollTableTools {...props} campaignId={campaignId}
          campaignTables={[...device.drafts, ...serverTables]} drafts={device.drafts} loadingTables={loadingTables}
          disabled={loadingTables || writing || owner === 'demo'} writing={writing} write={write} remote={remote}
          saveDrafts={saveDrafts} current={current} remove={remove}
        />
      )}
    </section>
  );
}

function RollTableTools({
  campaignId, campaignTables, drafts, loadingTables, disabled, writing, write, remote, saveDrafts, current, remove,
  onSaveAsNote, allowDisplay = true, allowAddNote = true,
}) {
  const { sending, send } = useDisplaySend(campaignId);
  const sendDisabled = !allowDisplay || disabled || sending || !campaignId;
  const [activeTableId, setActiveTableId] = useState('travel-d20');
  const [lastRoll, setLastRoll] = useState(null);
  const [pendingRoll, setPendingRoll] = useState(null);
  const revealedRoll = useRef(null);
  const [matchRows, setMatchRows] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [original, setOriginal] = useState(null);
  const editingTableId = original?.id;
  const [tableSearch, setTableSearch] = useState('');
  const [rowSearch, setRowSearch] = useState('');
  const [editionFilter, setEditionFilter] = useState('all');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState('general');
  const [newDescription, setNewDescription] = useState('');
  const [newLines, setNewLines] = useState('1: Something goes badly wrong\n2: A difficult complication appears\n3: The party finds a clue\n4: The party gets a small advantage');
  const [bulkText, setBulkText] = useState('');

  useEffect(() => { setRowSearch(''); }, [activeTableId]);

  const tables = useMemo(() => [
    ...CORE_STARTER_TABLES.map(table => ({ ...table, entries: normaliseEntries(table.entries), locked: true, source: 'starter' })),
    ...GM_REFERENCE_PACK_TABLES_BY_EDITION.map(table => ({ ...table, entries: normaliseEntries(table.entries), locked: true })),
    ...campaignTables.map(table => ({ ...table, entries: normaliseEntries(table.entries), locked: false, source: table.source || (table.localOnly ? 'local' : 'campaign') })),
  ], [campaignTables]);

  const filteredTables = useMemo(() => {
    const needle = tableSearch.trim().toLowerCase();
    return tables.filter(table => matchesEditionFilter(table, editionFilter) && (!needle || tableSearchText(table).includes(needle)));
  }, [editionFilter, tableSearch, tables]);

  useEffect(() => {
    const hasSearch = tableSearch.trim().length > 0;
    if (!hasSearch || filteredTables.length === 0) return;
    setActiveTableId(currentId => filteredTables.some(table => table.id === currentId) ? currentId : filteredTables[0].id);
  }, [filteredTables, tableSearch]);

  const activeTable = tables.find(table => table.id === activeTableId) || filteredTables[0] || tables[0];
  const activeEntries = normaliseEntries(activeTable?.entries || []);
  const activeIsRollable = isRollableTable(activeTable);
  const filteredActiveEntries = useMemo(() => {
    const needle = rowSearch.trim().toLowerCase();
    if (!needle) return activeEntries;
    return activeEntries.filter(entry => entrySearchText(entry).includes(needle));
  }, [activeEntries, rowSearch]);
  const bulkPreviewCount = parseBulkTables(bulkText).length;
  const editedRows = useMemo(() => showCreate ? parseEditableTableText(newLines).entries : [], [showCreate, newLines]);
  const suggestedDie = dieForTable(editedRows);
  const savedDie = dieForTable(editedRows, original?.die);
  const chosenDie = matchRows ? suggestedDie : savedDie;

  const resetTableForm = () => {
    setOriginal(null);
    setNewName('');
    setNewCategory('general');
    setNewDescription('');
    setNewLines('');
    setShowCreate(false);
  };

  const startCreateTable = () => {
    setOriginal(null);
    setNewName('');
    setNewCategory('general');
    setNewDescription('');
    setNewLines('1: Something goes badly wrong\n2: A difficult complication appears\n3: The party finds a clue\n4: The party gets a small advantage');
    setShowCreate(true);
  };

  const startEditTable = (table) => {
    if (!table || table.locked) return;
    setOriginal(table);
    setMatchRows(false);
    setNewName(table.name || '');
    setNewCategory(table.category || 'general');
    setNewDescription(table.description || '');
    setNewLines(entriesToEditableText(table));
    setShowCreate(true);
  };

  const rollTable = (table = activeTable) => {
    if (pendingRoll || !isRollableTable(table)) return;
    const entries = normaliseEntries(table.entries);
    const result = resolveRollTableResult({ die: table.die, entries });
    if (!result.roll) {
      toast.error('Could not roll this table', { description: result.error });
      return;
    }
    const next = {
      id: Date.now(),
      tableId: table.id,
      tableName: table.name,
      die: `d${result.sides}`,
      sides: result.sides,
      roll: result.roll,
      range: result.entry?.range,
      text: result.entry?.text,
      error: result.error,
      createdAt: new Date().toISOString(),
    };
    setActiveTableId(table.id);
    setLastRoll(null);
    // The shared tray supports dice through d100. Never clamp a custom
    // larger die to the wrong face or roll a second time for the animation.
    if (result.sides > 100) showResult(next);
    else setPendingRoll(next);
  };

  function showResult(result) {
    // Dismissing the throw early still resolves the same roll exactly once.
    if (revealedRoll.current === result) return;
    revealedRoll.current = result;
    if (result.error) toast.error('Uncovered roll', { description: result.error });
    else setLastRoll(result);
  }

  async function saveNew(payload) {
    try {
      return await remote(payload);
    } catch (error) {
      // A server refusal or malformed response is not an offline save.
      if (!current() || error.unconfirmed || error.rqkAuthScopeChanged || error.response?.status < 500) throw error;
      const draft = { ...payload, id: 'local-' + (globalThis.crypto?.randomUUID?.() || Date.now()), localOnly: true };
      if (!saveDrafts([draft, ...drafts])) return null;
      toast.warning('Saved on this device only. Check your campaign before adding another copy.');
      return draft;
    }
  }

  const saveTable = () => write(async () => {
    const name = newName.trim();
    const payload = tablePayloadFromForm({ name, category: newCategory, description: newDescription, lines: newLines, original, matchRows });
    if (!name) return toast.error('Give the table a name');
    if (payload.entries.length < 1) return toast.error('Add at least one table row');
    if (editingTableId) {
      const target = campaignTables.find(table => table.id === editingTableId);
      if (!target || target.updated_at !== original.updated_at || target.name !== original.name ||
          JSON.stringify(normaliseEntries(target.entries)) !== JSON.stringify(original.entries)) {
        return toast.error('This table changed. Copy your edits and reopen the latest version before saving.');
      }
      if (target.localOnly) {
        const updated = { ...target, ...payload, updated_at: new Date().toISOString() };
        if (!saveDrafts(drafts.map(table => table.id === editingTableId ? updated : table))) return;
        toast.success('Device draft updated');
      } else {
        await remote(payload, editingTableId);
        if (!current()) return;
        toast.success('Table updated');
      }
      setActiveTableId(editingTableId);
    } else {
      const saved = await saveNew(payload);
      if (!saved || !current()) return;
      setActiveTableId(saved.id);
      if (!saved.localOnly) toast.success('Table saved to campaign');
    }
    resetTableForm();
  });

  const importBulkTables = () => write(async () => {
    const sections = bulkSections(bulkText);
    const parsed = parseBulkTables(bulkText);
    if (!parsed.length || parsed.length !== sections.length) return toast.error('Give every table a name and at least one row.');
    if (parsed.length > 40) return toast.error('Import up to 40 tables at a time.');
    let completed = 0;
    try {
      for (const table of parsed) {
        const saved = await remote(table);
        if (!current()) return;
        if (!completed) setActiveTableId(saved.id);
        completed += 1;
      }
    } catch (error) {
      if (!current() || deniesAccess(error)) throw error;
      // Keep the original input for the unconfirmed portion. Resubmitting a
      // complete batch here would duplicate every successful POST.
      setBulkText(sections.slice(completed).join('\n---\n'));
      toast.error(`${completed} of ${parsed.length} confirmed. Check the campaign before retrying the remaining text.`);
      return;
    }
    setBulkText('');
    setShowBulkImport(false);
    toast.success(`Imported ${completed} table${completed === 1 ? '' : 's'}`);
  });

  const saveCopyToCampaign = table => write(async () => {
    const saved = await saveNew(tablePayloadFromExisting(table));
    if (!saved || !current()) return;
    setActiveTableId(saved.id);
    if (!saved.localOnly) toast.success('Structured copy saved to campaign');
  });

  const copyRowToClipboard = (entry) => copyText(rowCopyText(activeTable, entry));

  const sendRowToDisplay = (entry) => {
    if (sendDisabled) return;
    return send('table-result', {
      eyebrow: activeIsRollable ? 'Table Result' : 'Reference Lookup',
      title: activeTable.name,
      die: activeIsRollable ? activeTable.die : 'Lookup',
      roll: entry.range,
      result: entry.text,
      display_target: 'standing-tv',
    }, activeIsRollable ? 'Table row saved to Player Display' : 'Reference lookup saved to Player Display');
  };

  const deleteCustomTable = tableId => write(async () => {
    const target = campaignTables.find(table => table.id === tableId);
    if (!target || !await remove(target)) return;
    if (activeTableId === tableId) setActiveTableId('travel-d20');
    if (editingTableId === tableId) resetTableForm();
    toast.success(target.localOnly ? 'Device draft removed' : 'Table removed');
  });

  const resultText = lastRoll ? `${lastRoll.tableName}: ${lastRoll.die} rolled ${lastRoll.roll} — ${lastRoll.text}` : '';
  const sendResultToDisplay = () => {
    if (!lastRoll || sendDisabled) return;
    return send('table-result', {
      eyebrow: 'Table Roll',
      title: lastRoll.tableName,
      roll: lastRoll.roll,
      die: lastRoll.die,
      result: lastRoll.text,
      display_target: 'standing-tv',
    }, 'Table result saved to Player Display');
  };

  return (
    <>
      <div style={buttonRowStyle}>
        <button type="button" disabled={disabled} onClick={() => setShowBulkImport(prev => !prev)} style={secondaryButtonStyle}><Upload size={15} /> {showBulkImport ? 'Close Import' : 'Bulk Import'}</button>
        <button type="button" disabled={disabled} onClick={() => showCreate ? resetTableForm() : startCreateTable()} style={secondaryButtonStyle}><Plus size={15} /> {showCreate ? 'Close' : 'Add Table'}</button>
      </div>

      {showBulkImport && (
        <fieldset disabled={writing} style={{ ...createBoxStyle, minWidth: 0, margin: 0 }}>
          <p style={subtitleStyle}>Paste several tables at once. Separate tables with <strong>---</strong>, or use <strong>Table Name:</strong> and <strong>Category:</strong> headings.</p>
          <label style={fieldStyle}><span style={labelStyle}>Bulk table text</span><textarea value={bulkText} onChange={(event) => setBulkText(event.target.value)} placeholder={'Table Name: Basic Weapons\nCategory: Weapons\n\nWeapon| Cost| Damage| Use\nClub| 1 sp| 1d4 bludgeoning| Basic blunt weapon\n---\nTable Name: Travel Results\nCategory: Travel\n\n1: Bad weather slows travel\n2: Signs of nearby monsters'} style={bulkTextareaStyle} /></label>
          <div style={buttonRowStyle}><button type="button" onClick={importBulkTables} disabled={disabled} style={primaryButtonStyle}><Upload size={14} /> {writing ? 'Importing...' : `Import ${bulkPreviewCount || ''} Table${bulkPreviewCount === 1 ? '' : 's'}`}</button><span style={mutedTextStyle}>{bulkPreviewCount ? `${bulkPreviewCount} table${bulkPreviewCount === 1 ? '' : 's'} detected` : 'No tables detected yet'}</span></div>
        </fieldset>
      )}

      {showCreate && (
        <fieldset disabled={writing} style={{ ...createBoxStyle, minWidth: 0, margin: 0 }}>
          <div style={formTitleRowStyle}><strong>{editingTableId ? 'Edit campaign table' : 'Create campaign table'}</strong>{editingTableId && <span>Structured columns are preserved if you keep the pipe header row.</span>}</div>
          <div style={formGridStyle}>
            <label style={fieldStyle}><span style={labelStyle}>Table name</span><input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Quirks of Fate, Basic Weapons, Potion Prices..." style={inputStyle} /></label>
            <label style={fieldStyle}><span style={labelStyle}>Category</span><select value={newCategory} onChange={(event) => setNewCategory(event.target.value)} style={inputStyle}>{CATEGORY_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          </div>
          <label style={fieldStyle}><span style={labelStyle}>Short use note</span><input value={newDescription} onChange={(event) => setNewDescription(event.target.value)} placeholder="When should you use this table?" style={inputStyle} /></label>
          <label style={fieldStyle}><span style={labelStyle}>Rows or roll results</span><textarea value={newLines} onChange={(event) => setNewLines(event.target.value)} placeholder="1: Bad result\n2-4: Complication\nWeapon | Cost | Damage | Use\nClub | 1 sp | 1d4 bludgeoning | Basic blunt weapon" style={textareaStyle} /></label>
          <div style={buttonRowStyle}>
            <strong role="status">{chosenDie === 'reference' ? 'Reference only' : 'Roll ' + chosenDie}</strong>
            {original?.die && savedDie !== suggestedDie && (
              <label style={dieChoiceStyle}>
                <input type="checkbox" checked={matchRows} onChange={event => setMatchRows(event.target.checked)} />
                {'Match these rows (' + suggestedDie + ')'}
              </label>
            )}
          </div>
          <div style={buttonRowStyle}><button type="button" onClick={saveTable} disabled={disabled} style={primaryButtonStyle}><Save size={14} /> {writing ? 'Saving...' : editingTableId ? 'Update Table' : 'Save Table'}</button><button type="button" disabled={disabled} onClick={resetTableForm} style={secondaryButtonStyle}>Cancel</button></div>
        </fieldset>
      )}

      <div style={layoutStyle}>
        <aside style={tableListStyle} aria-label="Available campaign tables">
          <div style={filterRowStyle}>{EDITION_FILTERS.map(([value, label]) => <button key={value} type="button" onClick={() => setEditionFilter(value)} style={filterChipStyle(editionFilter === value)}>{label}</button>)}</div>
          <label style={searchBoxStyle}><Search size={14} /><input value={tableSearch} onChange={(event) => setTableSearch(event.target.value)} placeholder="Search tables, rows, weapons, potions..." style={searchInputStyle} /></label>
          {loadingTables && <p style={mutedTextStyle}>Loading campaign tables...</p>}
          {!loadingTables && filteredTables.length === 0 && <div style={noResultsStyle}><strong>No tables found</strong><span>Try a broader term, clear the edition filter, or add a campaign table.</span></div>}
          {filteredTables.map(table => {
            const active = table.id === activeTable.id;
            return <button key={table.id} type="button" onClick={() => setActiveTableId(table.id)} style={tableButtonStyle(active)}><BookOpen size={15} /><span style={{ minWidth: 0 }}><strong>{table.name}</strong><small>{categoryLabel(table.category)} · {sourceLabel(table)}</small></span></button>;
          })}
        </aside>

        <main style={rollerStyle}>
          <div style={activeHeaderStyle}>
            <div style={{ minWidth: 0 }}><p style={eyebrowStyle}>{categoryLabel(activeTable.category)} · {activeIsRollable ? activeTable.die : 'Reference table'}{activeTable.editionLabel ? ` · ${activeTable.editionLabel}` : ''}</p><h4 style={activeTitleStyle}>{activeTable.name}</h4><p style={subtitleStyle}>{activeTable.description}</p></div>
            <div style={buttonRowStyle}>
              {activeTable.locked && activeTable.source !== 'starter' && <button type="button" onClick={() => saveCopyToCampaign(activeTable)} disabled={disabled} style={secondaryButtonStyle}><Save size={14} /> {writing ? 'Saving...' : 'Save Copy'}</button>}
              {!activeTable.locked && <button type="button" disabled={disabled} onClick={() => startEditTable(activeTable)} style={secondaryButtonStyle}>Edit</button>}
              {!activeTable.locked && <button type="button" disabled={disabled} onClick={() => deleteCustomTable(activeTable.id)} style={dangerButtonStyle}><Trash2 size={14} /> Delete</button>}
            </div>
          </div>

          {activeIsRollable ? <button type="button" onClick={() => rollTable(activeTable)} disabled={Boolean(pendingRoll)} style={rollButtonStyle}><Dice6 size={22} /> Roll {activeTable.die || 'd20'}</button> : <div style={referenceOnlyStyle}>Reference only — use this table for quick lookup during prep or live play. Use Copy or TV on a row to share one lookup cleanly.</div>}

          {lastRoll && lastRoll.tableId === activeTable.id ? <section role="status" style={resultStyle}><p style={resultMetaStyle}>{lastRoll.tableName} · {lastRoll.die} result</p><strong style={rollNumberStyle}>{lastRoll.roll}</strong><p style={resultTextStyle}>{lastRoll.text}</p><div style={buttonRowStyle}><button type="button" onClick={() => copyText(resultText)} style={secondaryButtonStyle}><Copy size={14} /> Copy</button>{allowAddNote && onSaveAsNote && <button type="button" onClick={() => onSaveAsNote(resultText)} style={secondaryButtonStyle}>Add to Notes</button>}{allowDisplay && <button type="button" onClick={sendResultToDisplay} disabled={sendDisabled} style={primaryButtonStyle}><Send size={14} /> Send to TV</button>}</div></section> : activeIsRollable ? <section style={emptyResultStyle}><p>Roll this table when you need a live result. It stays private until you copy, save, or send it to the player display.</p></section> : null}

          <section style={entriesStyle}>
            <div style={entriesHeaderStyle}>
              <strong>{filteredActiveEntries.length} of {activeEntries.length} rows</strong>
              <label style={rowSearchBoxStyle}><Search size={13} /><input value={rowSearch} onChange={(event) => setRowSearch(event.target.value)} placeholder="Search rows: rapier, vex, healing..." style={rowSearchInputStyle} /></label>
            </div>
            <StructuredEntries table={activeTable} entries={filteredActiveEntries} activeIsRollable={activeIsRollable} allowDisplay={allowDisplay} sendDisabled={sendDisabled} onCopyRow={copyRowToClipboard} onSendRow={sendRowToDisplay} />
            {rowSearch && filteredActiveEntries.length === 0 && <p style={mutedTextStyle}>No rows match “{rowSearch}”.</p>}
          </section>
        </main>
      </div>
      {pendingRoll && (
        <DiceRollFlicker
          key={pendingRoll.id} rollId={pendingRoll.id} isOpen theme="gm"
          label={pendingRoll.tableName} total={pendingRoll.roll}
          rolls={[{ sides: pendingRoll.sides, result: pendingRoll.roll }]}
          onReveal={() => showResult(pendingRoll)}
          onClose={() => { showResult(pendingRoll); setPendingRoll(null); }}
        />
      )}
    </>
  );
}

const dieChoiceStyle = { display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, cursor: 'pointer' };
const shellStyle = { display: 'grid', gap: 10, color: theme.text, fontFamily: fontStack };
const headerStyle = { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap', background: theme.card, border: `1px solid ${theme.line}`, borderLeft: `1px solid ${theme.pink}`, padding: 12 };
const eyebrowStyle = { margin: 0, color: theme.red, fontSize: 10, fontWeight: 950, letterSpacing: '0.12em', textTransform: 'uppercase' };
const titleStyle = { margin: '3px 0 4px', color: theme.text, fontSize: 22, lineHeight: 1.08, fontWeight: 950 };
const subtitleStyle = { margin: 0, color: theme.soft, fontSize: 12, lineHeight: 1.45 };
const statusStyle = (ready) => ({ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', background: ready ? 'rgba(22, 101, 52, 0.16)' : 'rgba(180, 83, 9, 0.16)', border: `1px solid ${ready ? 'rgba(74, 222, 128, 0.35)' : 'rgba(251, 191, 36, 0.35)'}`, color: theme.soft, padding: '8px 10px', fontSize: 12 });
const layoutStyle = { display: 'grid', gridTemplateColumns: 'minmax(240px, 0.36fr) minmax(0, 1fr)', gap: 10 };
const tableListStyle = { display: 'grid', gap: 7, alignSelf: 'start', maxHeight: '72vh', overflowY: 'auto', paddingRight: 4 };
const tableButtonStyle = (active) => ({ minHeight: 66, display: 'flex', alignItems: 'flex-start', gap: 8, textAlign: 'left', border: `1px solid ${active ? theme.red : theme.line}`, background: active ? 'rgba(var(--guild-h3-rgb),0.10)' : theme.card, color: theme.text, padding: 10, cursor: 'pointer', fontFamily: fontStack });
const rollerStyle = { display: 'grid', gap: 10, background: theme.panel, border: `1px solid ${theme.line}`, padding: 10, minWidth: 0 };
const activeHeaderStyle = { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' };
const activeTitleStyle = { margin: '2px 0 5px', color: theme.text, fontSize: 20, fontWeight: 950 };
const rollButtonStyle = { minHeight: 74, border: `1px solid ${theme.pink}`, background: theme.card, color: theme.text, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 10, fontSize: 18, fontWeight: 950, cursor: 'pointer', fontFamily: fontStack };
const referenceOnlyStyle = { minHeight: 46, display: 'flex', alignItems: 'center', background: theme.bg, border: `1px solid ${theme.line}`, color: theme.soft, padding: '0 12px', fontSize: 13, fontWeight: 800 };
const resultStyle = { display: 'grid', gap: 8, background: theme.bg, border: `1px solid ${theme.lineStrong}`, padding: 14 };
const resultMetaStyle = { margin: 0, color: theme.muted, fontSize: 11, fontWeight: 950, textTransform: 'uppercase', letterSpacing: '0.08em' };
const rollNumberStyle = { display: 'inline-grid', placeItems: 'center', width: 58, height: 58, background: 'rgba(var(--guild-h3-rgb),0.10)', border: `1px solid ${theme.pink}`, color: theme.text, fontSize: 30, fontWeight: 950 };
const resultTextStyle = { margin: 0, color: theme.text, fontSize: 17, lineHeight: 1.45, fontWeight: 850 };
const emptyResultStyle = { minHeight: 100, display: 'grid', placeItems: 'center', textAlign: 'center', background: theme.bg, border: `1px dashed ${theme.line}`, color: theme.soft, padding: 20 };
const noResultsStyle = { display: 'grid', gap: 4, background: theme.bg, border: `1px dashed ${theme.line}`, color: theme.soft, padding: 12, fontSize: 12, lineHeight: 1.35 };
const createBoxStyle = { display: 'grid', gap: 8, background: theme.panel, border: `1px solid ${theme.line}`, padding: 10 };
const formTitleRowStyle = { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', flexWrap: 'wrap', color: theme.soft, fontSize: 12 };
const formGridStyle = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 8 };
const fieldStyle = { display: 'grid', gap: 5 };
const labelStyle = { color: theme.muted, fontSize: 10, fontWeight: 950, textTransform: 'uppercase', letterSpacing: '0.08em' };
const inputStyle = { minHeight: 36, background: theme.bg, color: theme.text, border: `1px solid ${theme.lineStrong}`, padding: '0 9px', outline: 'none', fontFamily: fontStack };
const textareaStyle = { minHeight: 130, background: theme.bg, color: theme.text, border: `1px solid ${theme.lineStrong}`, padding: 9, outline: 'none', fontFamily: fontStack, resize: 'vertical' };
const bulkTextareaStyle = { ...textareaStyle, minHeight: 210 };
const filterRowStyle = { display: 'flex', gap: 5, flexWrap: 'wrap' };
const filterChipStyle = (active) => ({ minHeight: 30, border: `1px solid ${active ? theme.red : theme.line}`, background: active ? 'rgba(var(--guild-h3-rgb),0.10)' : theme.bg, color: theme.text, padding: '0 9px', fontSize: 11, fontWeight: 950, cursor: 'pointer', fontFamily: fontStack });
const searchBoxStyle = { display: 'flex', alignItems: 'center', gap: 7, minHeight: 38, background: theme.bg, border: `1px solid ${theme.line}`, color: theme.muted, padding: '0 9px' };
const searchInputStyle = { flex: 1, minWidth: 0, background: 'transparent', border: 0, outline: 'none', color: theme.text, fontFamily: fontStack };
const rowSearchBoxStyle = { display: 'flex', alignItems: 'center', gap: 7, minHeight: 34, minWidth: 'min(100%, 320px)', background: theme.card, border: `1px solid ${theme.line}`, color: theme.muted, padding: '0 8px', textTransform: 'none', letterSpacing: 0 };
const rowSearchInputStyle = { flex: 1, minWidth: 0, background: 'transparent', border: 0, outline: 'none', color: theme.text, fontFamily: fontStack, fontSize: 12 };
const buttonRowStyle = { display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' };
const primaryButtonStyle = { minHeight: 44, border: `1px solid ${theme.pink}`, background: theme.card, color: theme.text, padding: '0 10px', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 950, cursor: 'pointer', fontFamily: fontStack };
const secondaryButtonStyle = { minHeight: 44, border: 0, background: theme.bg, color: theme.text, padding: '0 10px', display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 900, cursor: 'pointer', fontFamily: fontStack };
const dangerButtonStyle = { minHeight: 32, border: 0, background: '#661111', color: theme.text, padding: '0 9px', display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 900, cursor: 'pointer', fontFamily: fontStack };
const mutedTextStyle = { margin: 0, color: theme.muted, fontSize: 12 };
const entriesStyle = { display: 'grid', gap: 8, background: theme.bg, border: `1px solid ${theme.line}`, padding: 10 };
const entriesHeaderStyle = { display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center', color: theme.muted, fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.06em', flexWrap: 'wrap' };
const entriesListStyle = { display: 'grid', gap: 5, maxHeight: 360, overflowY: 'auto' };
// On a narrow panel, wrap the action pair underneath before squeezing the result.
const rangeStyle = { flex: '0 0 3rem' };
const rowTextStyle = { flex: '1 1 7rem', minWidth: 0 };
const entryRowStyle = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', overflowWrap: 'anywhere', background: theme.card, borderLeft: `1px solid ${theme.pink}`, padding: '7px 9px', color: theme.soft, fontSize: 12, lineHeight: 1.35 };
const structuredTableWrapStyle = { overflowX: 'auto', maxHeight: 420, border: `1px solid ${theme.line}`, background: theme.card };
const structuredTableStyle = { width: '100%', borderCollapse: 'collapse', minWidth: 720, fontSize: 12, color: theme.soft };
const tableHeaderCellStyle = { position: 'sticky', top: 0, zIndex: 1, textAlign: 'left', background: theme.bg, color: theme.text, padding: '8px 9px', borderBottom: `1px solid ${theme.lineStrong}`, whiteSpace: 'nowrap', fontWeight: 950 };
const tableCellStyle = { padding: '8px 9px', borderBottom: `1px solid ${theme.line}`, verticalAlign: 'top', lineHeight: 1.35 };
const tableFirstCellStyle = { ...tableCellStyle, color: theme.text, fontWeight: 900, whiteSpace: 'nowrap' };
const rowActionStyle = { display: 'inline-flex', marginInlineStart: 'auto', gap: 5, justifyContent: 'flex-end', flexWrap: 'wrap' };
const rowActionButtonStyle = { minHeight: 44, minWidth: 44, justifyContent: 'center', border: `1px solid ${theme.line}`, background: theme.bg, color: theme.text, padding: '0 7px', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 900, cursor: 'pointer', fontFamily: fontStack };

if (typeof document !== 'undefined' && !document.getElementById('live-roll-tables-panel-css')) {
  const style = document.createElement('style');
  style.id = 'live-roll-tables-panel-css';
  style.textContent = `
    @media (max-width: 860px) {
      [data-testid="live-roll-tables-panel"] > div:last-child {
        grid-template-columns: 1fr !important;
      }
    }
  `;
  document.head.appendChild(style);
}
