// A client that closes its connection while its request is read (a phone sent to the
// background, a dropped connection) leaves no one to answer: the server reports no failure.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, type AddressInfo } from 'node:net';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { backOfficeServer } from './app.ts';
import type { BackOfficeServerOptions } from './types.ts';

test('a request whose client went away while it was read is no failure of the server', async () => {
  const reported: unknown[] = [];
  const server = backOfficeServer({
    accounts: {} as BackOfficeServerOptions['accounts'],
    tokens: {} as BackOfficeServerOptions['tokens'],
    reportError: (error) => reported.push(error),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const { port } = server.address() as AddressInfo;
    // Half of a sign-in body, then the connection closes.
    const socket = connect(port, '127.0.0.1');
    await once(socket, 'connect');
    socket.write(
      'POST /api/api-token-auth HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\n' +
        'Content-Length: 200\r\n\r\n{"username":"som',
    );
    await setTimeout(100);
    socket.destroy();
    await setTimeout(200);
    assert.deepEqual(reported, []);

    // Any other failure still reaches the error reporter.
    const answer = await fetch(`http://127.0.0.1:${port}/api/api-token-auth`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'someone', password: 'secret' }),
    });
    assert.equal(answer.status, 503);
    assert.equal(reported.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
