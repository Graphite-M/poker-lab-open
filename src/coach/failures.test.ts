import { describe, expect, it } from 'vitest';
import { classifyModelError, describeFailure, type ErrorFacts } from './failures';

const facts = (status: number, message: string, details: readonly unknown[] = []): ErrorFacts => ({
  name: 'AIError',
  message,
  code: 'fetch-error',
  status,
  details,
});

describe('cloud authorization failures', () => {
  it('identifies an explicit App attestation refusal and stops the cloud chain', () => {
    const failure = classifyModelError(facts(403, 'App attestation failed.'), 'in_cloud', 'gemini-3.5-flash-lite');

    expect(failure).toMatchObject({ kind: 'appCheck', retrySameAfterMs: null, tryAnotherModel: false });
    expect(describeFailure(failure)).toBe('Firebase App Check rejected this cloud request. No automatic retry was sent.');
  });

  it('uses structured App Check reason metadata when the message is generic', () => {
    const failure = classifyModelError(
      facts(403, 'Permission denied on the service.', [{ reason: 'APP_CHECK_TOKEN_INVALID', domain: 'firebase.google.com' }]),
      'in_cloud',
      'gemini-3.5-flash-lite',
    );

    expect(failure.kind).toBe('appCheck');
    expect(failure.tryAnotherModel).toBe(false);
  });

  it('does not label a generic 403 permission refusal as App Check', () => {
    const failure = classifyModelError(facts(403, 'Permission denied on the service.'), 'in_cloud', 'gemini-3.5-flash-lite');

    expect(failure.kind).toBe('denied');
    expect(describeFailure(failure)).toBe('The cloud service denied this request. No automatic retry was sent.');
    expect(failure.tryAnotherModel).toBe(false);
  });

  it('does not label a generic 401 as App Check', () => {
    const failure = classifyModelError(facts(401, 'The API key is not authorized.'), 'in_cloud', 'gemini-3.5-flash-lite');

    expect(failure.kind).toBe('unauthorized');
    expect(describeFailure(failure)).toBe('The cloud service did not authorize this request. No automatic retry was sent.');
    expect(failure.tryAnotherModel).toBe(false);
  });

  it('continues to permit the configured Nano-to-cloud fallback', () => {
    const failure = classifyModelError(facts(0, 'Local LanguageModel API unavailable.'), 'on_device', 'gemini-3.5-flash-lite');

    expect(failure.tryAnotherModel).toBe(true);
  });
});
