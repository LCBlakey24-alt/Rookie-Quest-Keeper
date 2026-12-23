import axios from 'axios';
import apiClient from './apiClient';
import { getAuthToken, setAuthToken } from './auth';

beforeEach(() => { localStorage.clear(); setAuthToken('current-token'); });
afterEach(() => localStorage.clear());

function unauthorized(config) {
  return new axios.AxiosError('Session expired', 'ERR_BAD_REQUEST', config, null, {
    status: 401, data: { detail: 'Session expired' }, config,
  });
}

test('a current-session 401 clears credentials and notifies the route gate', async () => {
  const changed = jest.fn();
  window.addEventListener('rqk:auth-scope-changed', changed);
  try {
    await expect(apiClient.get('/campaigns', { adapter: async config => { throw unauthorized(config); } })).rejects.toThrow('Session expired');
    expect(getAuthToken()).toBeNull();
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener('rqk:auth-scope-changed', changed);
  }
});

test('a late 401 for an old request preserves a newer sign-in', async () => {
  await expect(apiClient.get('/campaigns', { adapter: async config => {
    setAuthToken('new-token');
    throw unauthorized(config);
  } })).rejects.toThrow('Session expired');
  expect(getAuthToken()).toBe('new-token');
});

test('a server outage preserves the current session', async () => {
  await expect(apiClient.get('/auth/me', { adapter: async config => {
    throw new axios.AxiosError('Unavailable', 'ERR_BAD_RESPONSE', config, null, { status: 503, data: {}, config });
  } })).rejects.toThrow('Unavailable');
  expect(getAuthToken()).toBe('current-token');
});

function sessionFor(subject, signature = 'fixture') {
  return ['header', btoa(JSON.stringify({ sub: subject, exp: 4102444800 })), signature].join('.');
}

test('a delayed campaign read cannot reach the next signed-in account', async () => {
  setAuthToken(sessionFor('fixture-one'));
  const request = apiClient.get('/campaigns/example/handouts', { adapter: async config => {
    setAuthToken(sessionFor('fixture-two'));
    return { config, status: 200, data: ['private test fixture'] };
  } });
  await expect(request).rejects.toMatchObject({ rqkAuthScopeChanged: true });
});

test('a refreshed session for the same GM still receives its campaign', async () => {
  setAuthToken(sessionFor('fixture-one'));
  const response = await apiClient.get('/campaigns/example/npcs', { adapter: async config => {
    setAuthToken(sessionFor('fixture-one', 'refreshed'));
    return { config, status: 200, data: ['test fixture'] };
  } });
  expect(response.data).toEqual(['test fixture']);
});

test('a read stamped for the previous account is refused before dispatch or offline fallback', async () => {
  setAuthToken(sessionFor('fixture-two'));
  const adapter = jest.fn();
  await expect(apiClient.get('/campaigns', {
    rqkCacheScope: 'user:fixture-one', adapter,
  })).rejects.toMatchObject({ rqkAuthScopeChanged: true });
  expect(adapter).not.toHaveBeenCalled();
});

test('an offline lookup cannot fall back to another GM’s campaign data', async () => {
  setAuthToken(sessionFor('fixture-one'));
  const request = apiClient.get('/campaigns/example/npcs', { adapter: async config => {
    setAuthToken(sessionFor('fixture-two'));
    throw new axios.AxiosError('Unavailable', 'ERR_NETWORK', config);
  } });
  await expect(request).rejects.toMatchObject({ rqkAuthScopeChanged: true });
});

test.each([
  ['get', '/account/profile'], ['get', '/auth/me'],
  ['put', '/account/update'], ['patch', '/auth/me'],
  ['delete', '/account/delete'], ['delete', '/auth/me'],
])('an interrupted %s %s rejects without logging out or inventing an offline result', async (method, url) => {
  const adapter = async config => { throw new axios.AxiosError('Interrupted', 'ERR_NETWORK', config); };
  const pending = apiClient.request({ method, url, adapter });
  await expect(pending).rejects.toMatchObject({ code: 'ERR_NETWORK' });
  expect(getAuthToken()).toBe('current-token');
});

test('account writes check the exact signed-in subject immediately before dispatch', async () => {
  setAuthToken(sessionFor('Player'));
  const adapter = jest.fn(async config => ({ data: {}, status: 200, config }));
  const pending = apiClient.delete('/account/delete', { adapter, rqkExpectedAccount: 'Player' });
  setAuthToken(sessionFor('player'));
  await expect(pending).rejects.toMatchObject({ rqkAuthScopeChanged: true });
  expect(adapter).not.toHaveBeenCalled();
});

test('a late account receipt cannot reach a different session, including a same-name sign-in', async () => {
  setAuthToken(sessionFor('Player'));
  const adapter = async config => {
    setAuthToken(sessionFor('Player', 'replacement'));
    return { data: {}, status: 200, config };
  };
  await expect(apiClient.put('/account/update', {}, { adapter, rqkExpectedAccount: 'Player' }))
    .rejects.toMatchObject({ rqkAuthScopeChanged: true });
});

test('an incorrect current password leaves the valid session intact, expiry still signs out', async () => {
  const wrong = async config => {
    const error = unauthorized(config);
    error.response.data.detail = 'Current password is incorrect';
    throw error;
  };
  await expect(apiClient.post('/account/change-password', {}, { adapter: wrong })).rejects.toMatchObject({
    response: { status: 401 },
  });
  expect(Boolean(getAuthToken())).toBe(true);
  await expect(apiClient.post('/account/change-password', {}, { adapter: async config => {
    throw unauthorized(config);
  } })).rejects.toMatchObject({ response: { status: 401 } });
  expect(getAuthToken()).toBeNull();
});

test('a support draft stays with the original session even when a name is reused before dispatch', async () => {
  const original = sessionFor('Member');
  setAuthToken(original);
  const adapter = jest.fn(async config => ({ data: {}, status: 200, config }));
  const request = apiClient.post('/feedback', {}, {
    adapter, rqkExpectedAccount: 'Member', rqkSessionCurrent: () => getAuthToken() === original,
  });
  setAuthToken(sessionFor('Member', 'another'));
  await expect(request).rejects.toMatchObject({ rqkAuthScopeChanged: true });
  expect(adapter).not.toHaveBeenCalled();
});

test.each(['reply', 'network failure'])('a different account reusing a name cannot inherit the previous %s', async outcome => {
  const token = account_id => ['fixture', btoa(JSON.stringify({ sub: 'Fixture', account_id, exp: 4102444800 })), 'fixture'].join('.');
  setAuthToken(token('first'));
  await expect(apiClient.get('/characters', { adapter: async config => {
    setAuthToken(token('second'));
    if (outcome === 'network failure') throw new axios.AxiosError('Unavailable', 'ERR_NETWORK', config);
    return { config, status: 200, data: ['private'] };
  } })).rejects.toMatchObject({ rqkAuthScopeChanged: true });
});

test('a pinned download with a stale permanent id cannot dispatch even with the same handle', async () => {
  setAuthToken('fixture.' + btoa(JSON.stringify({ sub: 'Fixture', account_id: 'second', exp: 4102444800 })) + '.fixture');
  const adapter = jest.fn();
  await expect(apiClient.get('/campaigns/example/npcs', {
    rqkCacheScope: 'account:first', adapter,
  })).rejects.toMatchObject({ rqkAuthScopeChanged: true });
  expect(adapter).not.toHaveBeenCalled();
});

test('a delayed offline write requires the original permanent account at dispatch', async () => {
  const signIn = id => setAuthToken('fixture.' + btoa(JSON.stringify({ sub: 'Fixture', account_id: id, exp: 4102444800 })) + '.fixture');
  const adapter = jest.fn(async config => ({ config, status: 200, data: {} }));
  const send = () => apiClient.post('/campaigns/one/roll-events', {}, { rqkExpectedAuthScope: 'account:first', adapter });
  signIn('second');
  await expect(send()).rejects.toMatchObject({ rqkAuthScopeChanged: true });
  expect(adapter).not.toHaveBeenCalled();
  signIn('first');
  await expect(send()).resolves.toMatchObject({ status: 200 });
  expect(adapter).toHaveBeenCalledTimes(1);
});
