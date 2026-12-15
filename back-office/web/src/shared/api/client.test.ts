// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

// How the console talks to the back-office: the session it sends, and what it makes of each
// kind of answer.
import { describe, expect, it, vi } from 'vitest';
import { backend, reply } from '../../test/backend.ts';
import { setLang } from '../i18n/index.ts';
import { backendRequest } from './client.ts';
import { SESSION_EXPIRED, accessToken, currentUser, signedIn } from './session.ts';
import { signIn } from './auth.ts';

async function failure(path: string) {
  try {
    await backendRequest(path);
  } catch (error) {
    return error as Error & { reason: string; status: number; payload: Record<string, unknown> };
  }
  throw new Error('The request did not fail');
}

describe('backendRequest', () => {
  it('sends the session’s token, and only when the request needs it', async () => {
    const api = backend({ routes: { '/x': { ok: 1 }, '/y': { status: 200 } } });

    await expect(backendRequest('/x', { method: 'POST', body: { a: 1 } })).resolves.toEqual({
      ok: 1,
    });
    await backendRequest('/x', { auth: false });

    const [first, second] = api.to('/x');
    expect(first.method).toBe('POST');
    expect(first.body).toEqual({ a: 1 });
    expect(first.authorization).toBe('Bearer test-access-token');
    expect(second.authorization).toBe('');
  });

  it('answers null for an empty body, and the text for a body that is not JSON', async () => {
    const api = backend();
    api.on('/empty', reply(204));
    api.fetch.mockImplementationOnce(async () => new Response(null, { status: 204 }));
    await expect(backendRequest('/empty')).resolves.toBeNull();
    api.fetch.mockImplementationOnce(async () => new Response('plain', { status: 200 }));
    await expect(backendRequest('/empty')).resolves.toBe('plain');
  });

  it('signs out when the token is no longer valid, and says so', async () => {
    const api = backend();
    api.on('/x', reply(403, { code: 'token_not_valid', detail: 'expired' }));
    const expired = vi.fn();
    window.addEventListener(SESSION_EXPIRED, expired);

    await expect(backendRequest('/x')).rejects.toThrow('Relácia vypršala. Prihláste sa znova.');

    window.removeEventListener(SESSION_EXPIRED, expired);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(signedIn()).toBe(false);
    expect(currentUser()).toBe('');
  });

  it('signs out an organization whose accreditation was revoked, saying why', async () => {
    const api = backend();
    api.on('/x', reply(403, { reason: 'AccreditationRevoked', detail: 'Revoked by its TAO.' }));
    let told = '';
    const listen = (event: Event) => (told = (event as CustomEvent).detail.message);
    window.addEventListener(SESSION_EXPIRED, listen);

    const error = await failure('/x');

    window.removeEventListener(SESSION_EXPIRED, listen);
    expect(error.reason).toBe('AccreditationRevoked');
    expect(error.status).toBe(403);
    expect(error.message).toBe('Revoked by its TAO.');
    expect(told).toBe('Revoked by its TAO.');
    expect(accessToken()).toBe('');
  });

  it('does not sign out a request made without a session', async () => {
    const api = backend({ authenticated: false });
    api.on('/x', reply(403, { reason: 'AccreditationRevoked', detail: 'Revoked.' }));
    const error = await failure('/x');
    expect(error.reason).toBe('AccreditationRevoked');
    expect(error.message).toBe('Revoked.');
  });

  it.each([
    ['its detail', { detail: 'Not allowed.', reason: 'Nope' }, 'Not allowed.', 'Nope'],
    ['its error', { error: 'Broken.' }, 'Broken.', ''],
    ['its message', { message: 'Wrong.' }, 'Wrong.', ''],
    ['its field errors', { name: ['Required.'], other: 5 }, 'name: Required.', ''],
  ])('explains a refusal by %s', async (_, json, message, reason) => {
    const api = backend();
    api.on('/x', reply(400, json));
    const error = await failure('/x');
    expect(error.message).toBe(message);
    expect(error.reason).toBe(reason);
    expect(error.status).toBe(400);
    expect(error.payload).toEqual(json);
  });

  it('explains a page of HTML by its title, or by its status without one', async () => {
    const api = backend();
    api.fetch.mockImplementationOnce(
      async () => new Response('<html><title>Bad\n  Gateway</title></html>', { status: 502 }),
    );
    expect((await failure('/x')).message).toBe('Backend vrátil chybovú stránku: Bad Gateway');

    api.fetch.mockImplementationOnce(
      async () => new Response('<html><body/></html>', { status: 500 }),
    );
    expect((await failure('/x')).message).toBe('Backend vrátil HTML chybovú stránku (HTTP 500).');

    api.fetch.mockImplementationOnce(
      async () => new Response(' too   many\nrequests ', { status: 429 }),
    );
    const plain = await failure('/x');
    expect(plain.message).toBe('too many requests');
    expect(plain.payload).toEqual({});
  });

  it('falls back to the status when the answer says nothing', async () => {
    const api = backend();
    api.fetch.mockImplementationOnce(async () => new Response('', { status: 503 }));
    expect((await failure('/x')).message).toBe('HTTP 503');
    api.fetch.mockImplementationOnce(async () => new Response('[]', { status: 500 }));
    expect((await failure('/x')).message).toBe('HTTP 500');
  });

  it('gives up on a back-office that does not answer in time', async () => {
    const api = backend();
    api.fetch.mockImplementationOnce(
      (_: unknown, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal!.addEventListener('abort', () =>
            reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          ),
        ),
    );
    await expect(backendRequest('/x', { timeoutMs: 5 })).rejects.toThrow(
      'Backend neodpovedá. Skontrolujte, či je MVP spustené, a skúste to znova.',
    );
  });

  it('passes on a network failure as it is', async () => {
    const api = backend();
    api.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(backendRequest('/x')).rejects.toThrow('Failed to fetch');
  });

  it('keeps a server’s message as it is in English', async () => {
    setLang('en');
    const api = backend();
    api.on('/x', reply(400, { detail: 'Not allowed.' }));
    expect((await failure('/x')).message).toBe('Not allowed.');
  });
});

describe('signIn', () => {
  it('keeps the session for the tab', async () => {
    backend({ authenticated: false });
    await signIn('bob', 'secret');
    expect(accessToken()).toBe('test-access-token');
    expect(currentUser()).toBe('bob');
  });
});
