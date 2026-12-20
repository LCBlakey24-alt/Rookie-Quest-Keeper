import { AUTH_TOKEN_KEY } from '@/lib/auth';
import { deleteCampaignOfflinePack } from './offlineCampaignPack';
import { deletePlayerOfflinePack } from './offlinePlayerCampaignPack';
import { removeOfflineMediaUrls } from './offlineMediaCache';

jest.mock('./offlineMediaCache', () => ({ removeOfflineMediaUrls: jest.fn() }));

const signIn = name => localStorage.setItem(AUTH_TOKEN_KEY,
  'fixture.' + btoa(JSON.stringify({ sub: name, account_id: name, exp: 4102444800 })) + '.fixture');
const scope = 'account:fixture-one';
const pack = {
  key: scope + '::gm:camp', scope, campaignId: 'camp', audience: 'gm', savedAt: 42,
  recordKeys: [scope + '::/npcs', scope + '::/shared', 'account:other::/private'],
  mediaUrls: ['https://example.test/portrait.png'],
};
const other = {
  ...pack, key: scope + '::player:camp', audience: 'player',
  recordKeys: [scope + '::/shared'], mediaUrls: ['https://example.test/shared.png'],
};

const original = Object.getOwnPropertyDescriptor(window, 'indexedDB');
afterEach(() => {
  localStorage.clear();
  if (original) Object.defineProperty(window, 'indexedDB', original);
  else delete window.indexedDB;
});

function installDb({ abort = false, switchAccount = false, failRead = false } = {}) {
  signIn('fixture-one');
  const deleted = [];
  const db = {
    close: jest.fn(),
    transaction: (names, mode) => {
      const tx = { abort: () => tx.onabort(), objectStore: name => ({
        get: key => read([pack, other].find(item => item.key === key)),
        index: () => ({ getAll: () => read([pack, other]) }),
        delete: key => deleted.push([name, key]),
      }) };
      function read(result) {
        const request = { result };
        Promise.resolve().then(() => {
          if (switchAccount) signIn('fixture-two');
          if (failRead) request.onerror?.();
          else request.onsuccess();
        });
        return request;
      }
      if (mode === 'readwrite') setTimeout(() => (abort ? tx.onabort() : tx.oncomplete()), 0);
      return tx;
    },
  };
  Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open: () => {
    const request = { result: db };
    Promise.resolve().then(() => request.onsuccess());
    return request;
  } } });
  return deleted;
}

test('a failed local transaction does not report success or clear media', async () => {
  installDb({ abort: true });
  await expect(deleteCampaignOfflinePack('camp', pack)).rejects.toThrow();
  expect(removeOfflineMediaUrls).not.toHaveBeenCalled();
});

test.each([{ switchAccount: true }, { failRead: true }])('a cancelled or failed read cannot authorize removal %j', async options => {
  const deleted = installDb(options);
  await expect(deleteCampaignOfflinePack('camp', pack)).rejects.toThrow();
  expect(deleted).toEqual([]);
  expect(removeOfflineMediaUrls).not.toHaveBeenCalled();
});

test('a replacement saved by another tab survives an old confirmation', async () => {
  const deleted = installDb();
  await expect(deleteCampaignOfflinePack('camp', { ...pack, savedAt: 41 })).rejects.toThrow();
  expect(deleted).toEqual([]);
});

test('removing the GM copy leaves shared keys and other accounts alone', async () => {
  const deleted = installDb();
  await deleteCampaignOfflinePack('camp', pack);
  expect(deleted).toContainEqual(['api-responses', scope + '::/npcs']);
  expect(deleted.filter(([store]) => store === 'api-responses')).toHaveLength(1);
  expect(deleted).toContainEqual(['campaign-packs', pack.key]);
  expect(deleted).not.toContainEqual(['campaign-packs', other.key]);
  expect(removeOfflineMediaUrls).toHaveBeenCalledWith(pack.mediaUrls, other.mediaUrls, scope);
});

test('removing only the player copy retains shared data', async () => {
  const deleted = installDb();
  await deletePlayerOfflinePack('camp', other);
  expect(deleted).toEqual([['campaign-packs', other.key]]);
});

test('a media cleanup failure reports partial completion after the copy is removed', async () => {
  const deleted = installDb();
  removeOfflineMediaUrls.mockRejectedValueOnce(new Error('Cache unavailable'));
  await expect(deletePlayerOfflinePack('camp', other)).resolves.toBe(false);
  expect(deleted).toEqual([['campaign-packs', other.key]]);
});
