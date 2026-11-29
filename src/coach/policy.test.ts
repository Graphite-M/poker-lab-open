import { describe, expect, it } from 'vitest';
import { chooseAppCheck, readFirebaseConfig, readFirebaseRuntimeSettings } from './firebaseConfig';
import { DEFAULT_COACH_POLICY, policyFromRemoteValues, resolveRoute, type CoachPolicy, type RouteInput } from './policy';

const base: RouteInput = { task: 'tableHand', policy: DEFAULT_COACH_POLICY, aiReady: true, online: true, consented: false };
const route = (changes: Partial<RouteInput>): ReturnType<typeof resolveRoute> => resolveRoute({ ...base, ...changes });
const withPolicy = (changes: Partial<CoachPolicy>): CoachPolicy => ({ ...DEFAULT_COACH_POLICY, ...changes });

describe('resolveRoute', () => {
  it('keeps table hands on Gemini Nano until the player chooses to send the focus to the cloud', () => {
    expect(route({})).toEqual({ kind: 'model', mode: 'only_on_device', cloudModel: 'gemini-3.5-flash-lite' });
    expect(route({ consented: true })).toEqual({ kind: 'model', mode: 'only_in_cloud', cloudModel: 'gemini-3.5-flash-lite' });
  });

  it('keeps table hands on the device without a network', () => {
    expect(route({ online: false })).toEqual({ kind: 'model', mode: 'only_on_device', cloudModel: 'gemini-3.5-flash-lite' });
  });

  it('never sends an imported hand to the cloud, whatever the template says', () => {
    const cloudy = withPolicy({ tableHandMode: 'only_in_cloud', reviewMode: 'only_in_cloud' });
    expect(route({ task: 'importedHand', policy: cloudy })).toMatchObject({ kind: 'model', mode: 'only_on_device' });
    expect(route({ task: 'importedHand', online: false })).toMatchObject({ mode: 'only_on_device' });
  });

  it('sends one imported hand summary to the cloud only after the player taps for it', () => {
    expect(route({ task: 'importedHand', consented: true })).toEqual({
      kind: 'model',
      mode: 'only_in_cloud',
      cloudModel: 'gemini-3.5-flash-lite',
    });
    expect(route({ task: 'importedHand', consented: true, online: false })).toEqual({ kind: 'offline', reason: 'offline' });
    expect(route({ task: 'importedHand', consented: true, policy: withPolicy({ enabled: false }) })).toEqual({
      kind: 'offline',
      reason: 'disabled',
    });
  });

  it('sends the session review only after consent', () => {
    expect(route({ task: 'sessionReview' })).toEqual({ kind: 'offline', reason: 'needsConsent' });
    expect(route({ task: 'sessionReview', consented: true })).toEqual({
      kind: 'model',
      mode: 'only_in_cloud',
      cloudModel: 'gemini-3.5-flash-lite',
    });
  });

  it('allows an on-device review without consent, because nothing leaves the device', () => {
    expect(route({ task: 'sessionReview', policy: withPolicy({ reviewMode: 'only_on_device' }) })).toMatchObject({
      kind: 'model',
      mode: 'only_on_device',
    });
  });

  it('answers offline when a cloud-only task has no network', () => {
    expect(route({ task: 'sessionReview', consented: true, online: false })).toEqual({ kind: 'offline', reason: 'offline' });
    expect(route({ policy: withPolicy({ tableHandMode: 'only_in_cloud' }), online: false })).toEqual({
      kind: 'offline',
      reason: 'offline',
    });
  });

  it('requires the exact hand consent when a normal table is configured for cloud-only inference', () => {
    const cloudOnly = withPolicy({ tableHandMode: 'only_in_cloud' });
    expect(route({ policy: cloudOnly })).toEqual({ kind: 'offline', reason: 'needsConsent' });
    expect(route({ policy: cloudOnly, consented: true })).toEqual({
      kind: 'model',
      mode: 'only_in_cloud',
      cloudModel: 'gemini-3.5-flash-lite',
    });
    expect(route({ policy: withPolicy({ tableHandMode: 'only_on_device' }), consented: true })).toEqual({
      kind: 'model',
      mode: 'only_on_device',
      cloudModel: 'gemini-3.5-flash-lite',
    });
  });

  it('answers offline when AI Logic is missing or switched off', () => {
    expect(route({ aiReady: false })).toEqual({ kind: 'offline', reason: 'notConfigured' });
    expect(route({ aiReady: false, localDeviceApi: true })).toEqual({
      kind: 'model',
      mode: 'only_on_device',
      cloudModel: 'gemini-3.5-flash-lite',
    });
    expect(route({ task: 'importedHand', aiReady: false, localDeviceApi: true })).toMatchObject({ kind: 'model', mode: 'only_on_device' });
    expect(route({ task: 'importedHand', aiReady: false, localDeviceApi: true, consented: true })).toEqual({
      kind: 'offline',
      reason: 'notConfigured',
    });
    expect(route({ task: 'sessionReview', aiReady: false, localDeviceApi: true })).toEqual({ kind: 'offline', reason: 'needsConsent' });
    expect(route({ task: 'sessionReview', aiReady: false, localDeviceApi: true, consented: true })).toEqual({
      kind: 'offline',
      reason: 'notConfigured',
    });
    expect(route({ policy: withPolicy({ enabled: false }) })).toEqual({ kind: 'offline', reason: 'disabled' });
  });
});

describe('policyFromRemoteValues', () => {
  it('reads valid values', () => {
    expect(
      policyFromRemoteValues({
        poker_coach_enabled: 'false',
        poker_table_hand_mode: 'prefer_in_cloud',
        poker_hand_cloud_model: 'gemini-4-hydrogen',
        poker_review_mode: 'prefer_in_cloud',
        poker_review_cloud_model: 'gemini-3.8-flash',
        poker_review_min_hands: '25',
      }),
    ).toEqual({
      enabled: false,
      tableHandMode: 'prefer_in_cloud',
      handCloudModel: 'gemini-4-hydrogen',
      reviewMode: 'prefer_in_cloud',
      reviewCloudModel: 'gemini-3.8-flash',
      reviewMinHands: 25,
      source: 'remote_config',
    });
  });

  it('keeps defaults for unknown modes, models outside the allow-list and bad numbers', () => {
    expect(
      policyFromRemoteValues({
        poker_table_hand_mode: 'always_cloud',
        poker_hand_cloud_model: 'gemini-2.5-pro',
        poker_review_min_hands: '-3',
      }),
    ).toEqual({ ...DEFAULT_COACH_POLICY, source: 'remote_config' });
  });
});

describe('Firebase build settings', () => {
  const config = {
    VITE_FIREBASE_API_KEY: 'key',
    VITE_FIREBASE_PROJECT_ID: 'project',
    VITE_FIREBASE_APP_ID: 'app',
  };

  it('needs the API key, project and app id', () => {
    expect(readFirebaseConfig(config)).toMatchObject({ apiKey: 'key', projectId: 'project', appId: 'app' });
    expect(readFirebaseConfig({ ...config, VITE_FIREBASE_APP_ID: ' ' })).toBeNull();
  });

  it('loads the public Firebase config from Hosting only off loopback when no build config is present', async () => {
    let fetchedUrl = '';
    let fetchOptions: RequestInit | undefined;
    const fetcher = async (input: string, init?: RequestInit): Promise<Response> => {
      fetchedUrl = input;
      fetchOptions = init;
      return new Response(JSON.stringify({ apiKey: 'host-key', projectId: 'poker-lab-coach', appId: 'host-app', recaptchaSiteKey: 'site' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      });
    };
    const hosted = await readFirebaseRuntimeSettings({}, { origin: 'https://poker-lab-hackathon.web.app', fetcher });
    expect(hosted).toEqual({
      config: { apiKey: 'host-key', projectId: 'poker-lab-coach', appId: 'host-app', authDomain: undefined, storageBucket: undefined, messagingSenderId: undefined },
      recaptchaSiteKey: 'site',
      recaptchaEnterpriseSiteKey: undefined,
    });
    expect(fetchedUrl).toBe('https://poker-lab-hackathon.web.app/__/firebase/init.json');
    expect(fetchOptions).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'error' });
    expect(fetchOptions?.signal).toBeInstanceOf(AbortSignal);

    let calls = 0;
    await readFirebaseRuntimeSettings({}, {
      origin: 'http://127.0.0.1:5173',
      fetcher: async () => { calls += 1; return new Response('{}'); },
    });
    expect(calls).toBe(0);

    await readFirebaseRuntimeSettings({}, {
      origin: 'https://unrelated.example',
      fetcher: async () => { calls += 1; return new Response('{}'); },
    });
    expect(calls).toBe(0);
  });

  it('rejects a different Firebase project and oversized Hosting config', async () => {
    const wrongProject = await readFirebaseRuntimeSettings({}, {
      origin: 'https://poker-lab-hackathon.web.app',
      fetcher: async () => new Response(JSON.stringify({ apiKey: 'key', projectId: 'another-project', appId: 'app' }), {
        headers: { 'Content-Type': 'application/json' },
      }),
    });
    expect(wrongProject).toBeNull();
    const oversized = await readFirebaseRuntimeSettings({}, {
      origin: 'https://poker-lab-hackathon.web.app',
      fetcher: async () => new Response('x'.repeat(17_000), { headers: { 'Content-Type': 'application/json' } }),
    });
    expect(oversized).toBeNull();
  });

  it('uses the public App Check site identifier served by the same Hosting site', async () => {
    const origin = 'https://poker-lab-hackathon.web.app';
    const calls: string[] = [];
    const settings = await readFirebaseRuntimeSettings({}, {
      origin, fetcher: async (url, options) => {
        calls.push(url);
        if (options?.method === 'HEAD') {
          return new Response(null, { headers: { 'X-Poker-AppCheck-Site': 'public-site' } });
        }
        return Response.json({ apiKey: 'host-key', projectId: 'poker-lab-coach', appId: 'app' });
      },
    });
    expect(calls).toEqual([`${origin}/__/firebase/init.json`, `${origin}/index.html`]);
    expect(settings?.recaptchaEnterpriseSiteKey).toBe('public-site');
  });

  it('prefers build config over Hosting and accepts a runtime App Check site key', async () => {
    let calls = 0;
    const hosted = await readFirebaseRuntimeSettings(config, {
      origin: 'https://poker.web.app',
      fetcher: async () => { calls += 1; return new Response('{}'); },
    });
    expect(hosted?.config).toMatchObject({ apiKey: 'key', projectId: 'project', appId: 'app' });
    expect(calls).toBe(0);
    expect(chooseAppCheck({}, false, { recaptchaSiteKey: 'host-site-key' })).toEqual({ kind: 'recaptchaV3', siteKey: 'host-site-key' });
  });

  it('uses the debug provider only in development or with a debug token', () => {
    expect(chooseAppCheck({}, true)).toEqual({ kind: 'debug', token: true });
    expect(chooseAppCheck({ VITE_FIREBASE_APPCHECK_DEBUG_TOKEN: 'abc-123' }, false)).toEqual({ kind: 'debug', token: 'abc-123' });
    expect(chooseAppCheck({ VITE_RECAPTCHA_SITE_KEY: 'v3' }, false)).toEqual({ kind: 'recaptchaV3', siteKey: 'v3' });
  });

  it('prefers reCAPTCHA Enterprise over v3 and stays off with no key', () => {
    expect(chooseAppCheck({ VITE_RECAPTCHA_SITE_KEY: 'v3', VITE_RECAPTCHA_ENTERPRISE_SITE_KEY: 'ent' }, false)).toEqual({
      kind: 'recaptchaEnterprise',
      siteKey: 'ent',
    });
    expect(chooseAppCheck({ VITE_FIREBASE_APPCHECK_DEBUG_TOKEN: 'false' }, false)).toEqual({ kind: 'off' });
  });
});
