/** Firebase's public web settings, read from build variables or Hosting at run time. */

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain?: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

export interface FirebaseRuntimeSettings {
  config: FirebaseWebConfig;
  recaptchaSiteKey?: string;
  recaptchaEnterpriseSiteKey?: string;
}

export type AppCheckPlan =
  | { kind: 'debug'; token: string | true }
  | { kind: 'recaptchaEnterprise'; siteKey: string }
  | { kind: 'recaptchaV3'; siteKey: string }
  | { kind: 'off' };

export type EnvRecord = Readonly<Record<string, string | boolean | undefined>>;

const text = (env: EnvRecord, key: string): string => {
  const value = env[key];
  return typeof value === 'string' ? value.trim() : '';
};

const EXPECTED_HOSTING_PROJECT = 'poker-lab-coach';
const MAX_HOSTED_CONFIG_BYTES = 16 * 1024;
const HOSTED_CONFIG_TIMEOUT_MS = 2_000;

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** Parses the public configuration returned by Firebase Hosting's reserved init endpoint. */
export function firebaseSettingsFromHostedJson(value: unknown): FirebaseRuntimeSettings | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const apiKey = nonEmpty(record.apiKey);
  const projectId = nonEmpty(record.projectId);
  const appId = nonEmpty(record.appId);
  if (apiKey === undefined || projectId === undefined || appId === undefined) return null;
  return {
    config: {
      apiKey,
      projectId,
      appId,
      authDomain: nonEmpty(record.authDomain),
      storageBucket: nonEmpty(record.storageBucket),
      messagingSenderId: nonEmpty(record.messagingSenderId),
    },
    recaptchaSiteKey: nonEmpty(record.recaptchaSiteKey),
    recaptchaEnterpriseSiteKey: nonEmpty(record.recaptchaEnterpriseSiteKey),
  };
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return true;
  }
}

function isFirebaseHostingOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    return host.endsWith('.web.app') || host.endsWith('.firebaseapp.com');
  } catch {
    return false;
  }
}

async function boundedResponseText(response: Response): Promise<string | null> {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_HOSTED_CONFIG_BYTES) return null;
  if (response.body === null) {
    const body = await response.text();
    return new TextEncoder().encode(body).byteLength <= MAX_HOSTED_CONFIG_BYTES ? body : null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_HOSTED_CONFIG_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(body);
}

/** The web app config embedded in this build, or null when it must be resolved at run time. */
export function readFirebaseConfig(env: EnvRecord): FirebaseWebConfig | null {
  const apiKey = text(env, 'VITE_FIREBASE_API_KEY');
  const projectId = text(env, 'VITE_FIREBASE_PROJECT_ID');
  const appId = text(env, 'VITE_FIREBASE_APP_ID');
  if (apiKey === '' || projectId === '' || appId === '') return null;
  const optional = (key: string): string | undefined => {
    const value = text(env, key);
    return value === '' ? undefined : value;
  };
  return {
    apiKey,
    projectId,
    appId,
    authDomain: optional('VITE_FIREBASE_AUTH_DOMAIN'),
    storageBucket: optional('VITE_FIREBASE_STORAGE_BUCKET'),
    messagingSenderId: optional('VITE_FIREBASE_MESSAGING_SENDER_ID'),
  };
}

/**
 * Resolves the Firebase web app config. A supplied build config wins; otherwise non-local
 * Hosting origins can provide their own public project config through `/__/firebase/init.json`.
 * Local development intentionally skips that reserved endpoint and can still use native Nano.
 */
export async function readFirebaseRuntimeSettings(
  env: EnvRecord,
  options: {
    origin?: string;
    fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  } = {},
): Promise<FirebaseRuntimeSettings | null> {
  const buildConfig = readFirebaseConfig(env);
  if (buildConfig !== null) {
    return {
      config: buildConfig,
      recaptchaSiteKey: text(env, 'VITE_RECAPTCHA_SITE_KEY') || undefined,
      recaptchaEnterpriseSiteKey: text(env, 'VITE_RECAPTCHA_ENTERPRISE_SITE_KEY') || undefined,
    };
  }

  const origin = options.origin ?? (typeof location === 'undefined' ? undefined : location.origin);
  if (origin === undefined || isLoopbackOrigin(origin) || !isFirebaseHostingOrigin(origin)) return null;
  const fetcher = options.fetcher ?? (typeof fetch === 'undefined' ? undefined : (input, init) => fetch(input, init));
  if (fetcher === undefined) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HOSTED_CONFIG_TIMEOUT_MS);
  try {
    const response = await fetcher(new URL('/__/firebase/init.json', origin).toString(), {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (!response.ok || response.redirected || !response.headers.get('content-type')?.toLowerCase().includes('application/json')) return null;
    const body = await boundedResponseText(response);
    if (body === null) return null;
    const hosted = firebaseSettingsFromHostedJson(JSON.parse(body));
    if (hosted === null) return null;
    if (hosted.config.projectId !== (text(env, 'VITE_FIREBASE_PROJECT_ID') || EXPECTED_HOSTING_PROJECT)) return null;
    let enterpriseKey = text(env, 'VITE_RECAPTCHA_ENTERPRISE_SITE_KEY') || hosted.recaptchaEnterpriseSiteKey;
    if (!enterpriseKey && !hosted.recaptchaSiteKey && !text(env, 'VITE_RECAPTCHA_SITE_KEY')) {
      // Hosting can supply its public App Check site identifier without changing the game files.
      try {
        const page = await fetcher(new URL('/index.html', origin).toString(), {
          method: 'HEAD', cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal,
        });
        if (page.ok && !page.redirected) enterpriseKey = nonEmpty(page.headers.get('X-Poker-AppCheck-Site'));
      } catch {
        // The on-device coach can still work when the host has no cloud configuration.
      }
    }
    return {
      ...hosted,
      recaptchaSiteKey: text(env, 'VITE_RECAPTCHA_SITE_KEY') || hosted.recaptchaSiteKey,
      recaptchaEnterpriseSiteKey: enterpriseKey,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Which App Check provider to start:
 * - the debug provider only in a development build or when a debug token is set;
 * - reCAPTCHA Enterprise when its site key is set;
 * - otherwise reCAPTCHA v3 with its site key;
 * - with none of these, App Check stays off (calls fail if the project enforces it).
 */
export function chooseAppCheck(
  env: EnvRecord,
  isDevBuild: boolean,
  runtime: Pick<FirebaseRuntimeSettings, 'recaptchaSiteKey' | 'recaptchaEnterpriseSiteKey'> = {},
): AppCheckPlan {
  const debugToken = text(env, 'VITE_FIREBASE_APPCHECK_DEBUG_TOKEN');
  const tokenSet = debugToken !== '' && debugToken !== 'false' && debugToken !== '0';
  if (tokenSet) return { kind: 'debug', token: debugToken === 'true' || debugToken === '1' ? true : debugToken };
  if (isDevBuild) return { kind: 'debug', token: true };
  const enterpriseKey = text(env, 'VITE_RECAPTCHA_ENTERPRISE_SITE_KEY') || runtime.recaptchaEnterpriseSiteKey || '';
  if (enterpriseKey !== '') return { kind: 'recaptchaEnterprise', siteKey: enterpriseKey };
  const v3Key = text(env, 'VITE_RECAPTCHA_SITE_KEY') || runtime.recaptchaSiteKey || '';
  if (v3Key !== '') return { kind: 'recaptchaV3', siteKey: v3Key };
  return { kind: 'off' };
}
