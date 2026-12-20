import apiClient, {
  applyCharacterCreationReadinessPolicy,
  assertExpectedAuthScope,
  applyLegacyApiCompatibility,
  applyLoginTimeoutPolicy,
  LOGIN_TIMEOUT_MS,
  shouldUseOfflineCache,
  wakeBackend,
} from './apiClient';
import { clearAuthToken, setAuthToken } from './auth';

function fakeJwt(subject) {
  const encode = value => window.btoa(JSON.stringify(value))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: subject })}.signature`;
}

test('spell-slot updates stay partial PATCH requests', async () => {
  const adapter = jest.fn(async config => ({ data: {}, status: 200, headers: {}, config }));
  await apiClient.patch('/characters/character-1', { spell_slots_remaining: { '1': 0 } }, { adapter });
  expect(adapter).toHaveBeenCalledWith(expect.objectContaining({
    method: 'patch',
    url: '/characters/character-1',
    data: JSON.stringify({ spell_slots_remaining: { '1': 0 } }),
  }));
});

describe('account-bound queued mutations', () => {
  afterEach(() => clearAuthToken());

  test('rejects a request when its expected account no longer matches', () => {
    expect(() => assertExpectedAuthScope(
      { rqkExpectedAuthScope: 'user:player-a' },
      'user:player-b',
    )).toThrow(/account changed/i);
  });

  test('an account switch before Axios dispatch cannot send the old roll with the new token', async () => {
    setAuthToken(fakeJwt('player-a'));
    const adapter = jest.fn(async config => ({ data: {}, status: 200, headers: {}, config }));
    const pending = apiClient.post('/campaigns/camp-a/roll-events', {}, {
      adapter,
      rqkExpectedAuthScope: 'user:player-a',
    });

    setAuthToken(fakeJwt('player-b'));

    await expect(pending).rejects.toMatchObject({ rqkAuthScopeChanged: true });
    expect(adapter).not.toHaveBeenCalled();
  });
});

describe('legacy account API compatibility', () => {
  test.each([
    ['get', '/account/profile', 'get', '/auth/me'],
    ['put', '/account/update', 'patch', '/auth/me'],
    ['post', '/account/change-password', 'post', '/auth/change-password'],
    ['delete', '/account/delete', 'delete', '/auth/me'],
  ])('%s %s maps to %s %s', (method, url, expectedMethod, expectedUrl) => {
    const mapped = applyLegacyApiCompatibility({ method, url, headers: {} });
    expect(mapped.method).toBe(expectedMethod);
    expect(mapped.url).toBe(expectedUrl);
  });

  test('leaves current routes unchanged', () => {
    const original = { method: 'get', url: '/campaigns/c1', headers: {} };
    expect(applyLegacyApiCompatibility(original)).toBe(original);
  });
});

describe('login timeout policy', () => {
  test('gives a sleeping backend a bounded wake-up window instead of waiting forever', () => {
    const configured = applyLoginTimeoutPolicy({ method: 'post', url: '/auth/login', timeout: 20000 });
    expect(LOGIN_TIMEOUT_MS).toBe(30000);
    expect(configured.timeout).toBe(LOGIN_TIMEOUT_MS);
    expect(configured.timeout).toBeGreaterThan(0);
  });

  test('keeps the normal timeout policy for other requests', () => {
    const original = { method: 'get', url: '/campaigns', timeout: 20000 };
    expect(applyLoginTimeoutPolicy(original)).toBe(original);
  });

  test('turns a login timeout into a useful retry message', async () => {
    const adapter = jest.fn(async config => {
      const error = new Error(`timeout of ${config.timeout}ms exceeded`);
      error.code = 'ECONNABORTED';
      error.config = config;
      throw error;
    });

    await expect(apiClient.post('/auth/login', { username: 'Rook', password: 'test' }, { adapter }))
      .rejects.toMatchObject({
        formattedDetail: expect.stringMatching(/server is taking longer than expected.*waking up.*try signing in again/i),
      });
  });
});

describe('offline cache gate', () => {
  test.each([
    [{ method: 'post', url: '/characters' }, false],
    [{ method: 'get', url: '/auth/me' }, false],
    [{ method: 'get', url: '/auth/me?fresh=1' }, false],
    [{ method: 'get', url: '/admin/check' }, false],
    [{ method: 'get', url: '/rook/chat' }, false],
    [{ method: 'get', url: '/privacy/requests' }, false],
    [{ method: 'get', url: '/privacy/requests?status=received' }, false],
    [{ method: 'get', url: '/campaigns' }, true],
    [{ method: 'get', url: '/characters/c1' }, true],
  ])('only considers signed-in data reads for offline caching', (config, expected) => {
    expect(shouldUseOfflineCache(config)).toBe(expected);
  });
});

describe('higher-level character creation request guard', () => {
  const payload = {
    creation_mode: 'full',
    level: 4,
    character_class: 'Fighter',
    subclass: 'Champion',
    edition: '2014',
  };

  test('blocks a full higher-level character when required choices are missing', async () => {
    const rqkCreationChoices = {
      levelChoices: {},
      detailChoices: {},
    };

    await expect(applyCharacterCreationReadinessPolicy(
      { method: 'post', url: '/characters', data: payload, rqkCreationChoices },
    )).rejects.toThrow(/Complete the required starting-level choices/i);
  });

  test('a different player’s stored choices cannot approve a new character', async () => {
    const old = 'rqk.full_character_creator_v2.';
    sessionStorage.setItem(old + 'level_choices', JSON.stringify({
      'asi-4': { mode: 'asi', abilityOne: 'strength', abilityTwo: 'constitution' },
    }));
    sessionStorage.setItem(old + 'detail_choices', JSON.stringify({
      classSpecific: { fightingStyles: ['Defense'] },
    }));
    try {
      await expect(applyCharacterCreationReadinessPolicy(
        { method: 'post', url: '/characters', data: payload },
      )).rejects.toMatchObject({ rqkValidation: true });
    } finally {
      sessionStorage.clear();
    }
  });

  test('allows the request once the required choices are complete', async () => {
    const rqkCreationChoices = {
      levelChoices: {
        'asi-4': { mode: 'asi', abilityOne: 'strength', abilityTwo: 'constitution' },
      },
      detailChoices: {
        classSpecific: { fightingStyles: ['Defense'] },
      },
    };
    const config = { method: 'post', url: '/characters', data: payload, rqkCreationChoices };

    await expect(applyCharacterCreationReadinessPolicy(config)).resolves.toBe(config);
  });

  test('blocks the final character request when a selected feat still needs an ability choice', async () => {
    const rqkCreationChoices = {
      levelChoices: {
        'asi-4': {
          mode: 'feat',
          featName: 'Flexible Athlete',
          featAbilityScoreIncrease: { choose: 1, from: ['strength', 'dexterity'], amount: 1 },
          featAbilityChoices: [],
        },
      },
      detailChoices: {
        classSpecific: { fightingStyles: ['Defense'] },
      },
    };

    await expect(applyCharacterCreationReadinessPolicy(
      { method: 'post', url: '/characters', data: payload, rqkCreationChoices },
    )).rejects.toMatchObject({
      rqkValidation: true,
      validationBlockers: expect.arrayContaining([
        'Choose 1 more ability score increase for Flexible Athlete.',
      ]),
    });
  });

  test('does not affect imports, edits, or level 1 creation', async () => {
    const imported = { method: 'post', url: '/characters', data: { creation_mode: 'import', level: 10 } };
    const levelOne = { method: 'post', url: '/characters', data: { creation_mode: 'full', level: 1 } };
    const edit = { method: 'patch', url: '/characters/c1', data: payload };

    await expect(applyCharacterCreationReadinessPolicy(imported)).resolves.toBe(imported);
    await expect(applyCharacterCreationReadinessPolicy(levelOne)).resolves.toBe(levelOne);
    await expect(applyCharacterCreationReadinessPolicy(edit)).resolves.toBe(edit);
  });
});

describe('backend wake-up', () => {
  test('pings the health endpoint without surfacing a failure', async () => {
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({ ok: true });

    await expect(wakeBackend()).resolves.toBe(true);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/health$/),
      expect.objectContaining({ method: 'GET', cache: 'no-store' })
    );

    global.fetch = originalFetch;
  });
});
