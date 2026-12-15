import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Transaction, Wallet, toQuantity } from 'ethers';
import {
  EbsiLedgerProvider,
  gasWithMargin,
  sendRegistryTransaction,
  sendSignedRegistryTransaction,
} from './ledger.ts';

const baseFee = 2_456_763n;

/**
 * A Ledger API that, like the pilot's, forwards reads but no fee method.
 * @returns Its URL and a way to close it.
 */
async function pilotLedger() {
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { id, method } = JSON.parse(body);
      const results: Record<string, unknown> = {
        eth_getBlockByNumber: {
          number: '0x10',
          hash: '0x' + '11'.repeat(32),
          parentHash: '0x' + '22'.repeat(32),
          timestamp: '0x1',
          nonce: '0x0000000000000000',
          difficulty: '0x0',
          gasLimit: '0x1fffffffffffff',
          gasUsed: '0x0',
          miner: '0x' + '00'.repeat(20),
          extraData: '0x',
          baseFeePerGas: toQuantity(baseFee),
          transactions: [],
        },
        eth_getTransactionCount: '0x0',
        eth_estimateGas: '0x5208',
      };
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify(
          method in results
            ? { jsonrpc: '2.0', id, result: results[method] }
            : { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not allowed' } },
        ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/ledger/v4/blockchains/besu`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('Without fee methods both legacy and EIP-1559 transactions pay twice the base fee', async () => {
  const ledger = await pilotLedger();
  const provider = new EbsiLedgerProvider(ledger.url, 1337, undefined, { feesFromBlock: true });
  try {
    const fees = await provider.getFeeData();
    assert.equal(fees.gasPrice, baseFee * 2n);
    assert.equal(fees.maxFeePerGas, baseFee * 2n);
    assert.equal(fees.maxPriorityFeePerGas, baseFee);

    // The governance signer asks for EIP-1559; a node with a minimum gas price refuses zero fees.
    const signer = Wallet.createRandom().connect(provider);
    const to = Wallet.createRandom().address;
    const eip1559 = Transaction.from(
      await signer.signTransaction(await signer.populateTransaction({ to, type: 2 })),
    );
    assert.equal(eip1559.maxFeePerGas, baseFee * 2n);
    assert.equal(eip1559.maxPriorityFeePerGas, baseFee);
    const legacy = await signer.populateTransaction({ to, type: 0 });
    assert.equal(legacy.gasPrice, baseFee * 2n);
  } finally {
    provider.destroy();
    await ledger.close();
  }
});

const HASH = '0x' + 'ab'.repeat(32);

/** A request the Ledger API received: its JSON-RPC method, parameters and bearer token. */
type Received = { method: string; params: any[]; token: string };

/**
 * A Ledger API that accepts writes with the right token and mines them at once.
 * @param answer - How it answers a write: a result, a JSON-RPC error, or an HTTP status.
 * @param status - The receipt's status: 1 for success.
 * @returns Its URL, the requests it received, and a way to close it.
 */
async function writableLedger(
  answer: (request: Received) => { result?: unknown; error?: unknown; status?: number },
  status = 1,
) {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      const { id, method, params } = JSON.parse(body);
      const one = { method, params, token: String(request.headers.authorization ?? '') };
      received.push(one);
      const reads: Record<string, unknown> = {
        eth_chainId: '0x539',
        eth_blockNumber: '0x11',
        eth_getBlockByNumber: {
          number: '0x10',
          hash: '0x' + '11'.repeat(32),
          parentHash: '0x' + '22'.repeat(32),
          timestamp: '0x1',
          nonce: '0x0000000000000000',
          difficulty: '0x0',
          gasLimit: '0x1fffffffffffff',
          gasUsed: '0x0',
          miner: '0x' + '00'.repeat(20),
          extraData: '0x',
          baseFeePerGas: '0x0',
          transactions: [],
        },
        eth_getTransactionCount: '0x3',
        eth_estimateGas: '0x5208',
        eth_getTransactionReceipt: {
          transactionHash: HASH,
          blockHash: '0x' + '11'.repeat(32),
          blockNumber: '0x10',
          transactionIndex: '0x0',
          from: '0x' + '01'.repeat(20),
          to: '0x' + '02'.repeat(20),
          contractAddress: null,
          logs: [],
          logsBloom: '0x' + '00'.repeat(256),
          gasUsed: '0x5208',
          cumulativeGasUsed: '0x5208',
          effectiveGasPrice: '0x0',
          status: toQuantity(status),
          type: '0x2',
        },
      };
      const write = method === 'eth_sendRawTransaction' || method === 'sendSignedTransaction';
      const result = write ? answer(one) : { result: reads[method] };
      response.statusCode = result.status ?? 200;
      response.setHeader('content-type', 'application/json');
      response.end(
        result.status && !result.error
          ? '{}'
          : JSON.stringify(
              result.error
                ? { jsonrpc: '2.0', id, error: result.error }
                : { jsonrpc: '2.0', id, result: result.result },
            ),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1/ledger`,
    received,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

const tokenRequired = (request: Received) =>
  request.token === 'Bearer fresh'
    ? { result: HASH }
    : { error: { code: -32600, message: 'Missing or invalid access token' } };

test('A signed transaction carries a token, and a fresh one when the first is refused', async () => {
  const ledger = await writableLedger(tokenRequired);
  const asked: boolean[] = [];
  const provider = new EbsiLedgerProvider(ledger.url, 1337, async (_raw, fresh) => {
    asked.push(fresh);
    return fresh ? 'fresh' : 'stale';
  });
  try {
    assert.equal(await provider.send('eth_sendRawTransaction', ['0x02']), HASH);
    assert.deepEqual(asked, [false, true]);
    const writes = ledger.received.filter((one) => one.method === 'eth_sendRawTransaction');
    assert.deepEqual(
      writes.map((one) => one.token),
      ['Bearer stale', 'Bearer fresh'],
    );
    // Reads need no token.
    assert.equal(await provider.send('eth_blockNumber', []), '0x11');
  } finally {
    provider.destroy();
    await ledger.close();
  }
});

test('A transaction the ledger refuses for another reason is not sent again', async () => {
  const ledger = await writableLedger(() => ({
    error: { code: -32000, message: 'nonce too low' },
  }));
  let asked = 0;
  const provider = new EbsiLedgerProvider(ledger.url, 1337, async () => {
    asked += 1;
    return 'fresh';
  });
  try {
    await assert.rejects(provider.send('eth_sendRawTransaction', ['0x02']), /nonce too low/);
    assert.equal(asked, 1);
  } finally {
    provider.destroy();
    await ledger.close();
  }
});

test('A broadcast without an answer the ledger can give says so', async () => {
  const pilot = await writableLedger(() => ({ error: { code: -32001, message: 'Unauthorized' } }));
  const failing = await writableLedger(() => ({ status: 502 }));
  const provider = new EbsiLedgerProvider(pilot.url, 1337);
  const down = new EbsiLedgerProvider(failing.url, 1337);
  try {
    // The pilot refuses a token with a message about it.
    await assert.rejects(
      provider.broadcastWithToken('0x02', 'x'),
      (error: Error & { code?: string }) => {
        assert.equal(error.code, 'TOKEN_REFUSED');
        return true;
      },
    );
    await assert.rejects(down.broadcastWithToken('0x02', undefined), /answered HTTP 502/);
    assert.equal(failing.received.at(-1)!.token, '');
  } finally {
    provider.destroy();
    down.destroy();
    await pilot.close();
    await failing.close();
  }
});

test('A registry call is signed, sent with its token and waited for', async () => {
  const ledger = await writableLedger(tokenRequired);
  const provider = new EbsiLedgerProvider(ledger.url, 1337, undefined, { feesFromBlock: true });
  const signer = Wallet.createRandom().connect(provider);
  const to = Wallet.createRandom().address;
  try {
    const receipt = await sendRegistryTransaction({
      provider,
      signer,
      to,
      data: '0x1234',
      token: 'fresh',
    });
    assert.equal(receipt.hash, HASH);
    const sent = Transaction.from(
      ledger.received.find((one) => one.method === 'eth_sendRawTransaction')!.params[0],
    );
    assert.equal(sent.to, to);
    assert.equal(sent.data, '0x1234');
    assert.equal(sent.nonce, 3);
  } finally {
    provider.destroy();
    await ledger.close();
  }
});

test('A registry call that reverts is a failure', async () => {
  const ledger = await writableLedger(tokenRequired, 0);
  const provider = new EbsiLedgerProvider(ledger.url, 1337, undefined, { feesFromBlock: true });
  const signer = Wallet.createRandom().connect(provider);
  try {
    await assert.rejects(
      sendRegistryTransaction({ provider, signer, to: signer.address, data: '0x', token: 'fresh' }),
      /The registry transaction did not succeed/,
    );
  } finally {
    provider.destroy();
    await ledger.close();
  }
});

test('A pilot registry call goes to the registry’s sendSignedTransaction, with a margin of gas', async () => {
  const ledger = await writableLedger((request) =>
    request.token === 'Bearer fresh' ? { result: HASH } : { status: 401 },
  );
  const provider = new EbsiLedgerProvider(ledger.url, 1337, undefined, { feesFromBlock: true });
  const signer = Wallet.createRandom();
  const to = Wallet.createRandom().address;
  const call = (token: string) =>
    sendSignedRegistryTransaction({
      provider,
      signer,
      jsonrpc: ledger.url + '/jsonrpc',
      to,
      data: '0xabcd',
      token,
      chainId: 1337,
    });
  try {
    assert.equal((await call('fresh')).hash, HASH);
    const [sent] = ledger.received.find((one) => one.method === 'sendSignedTransaction')!.params;
    assert.equal(sent.protocol, 'eth');
    assert.equal(sent.unsignedTransaction.to, to);
    assert.equal(sent.unsignedTransaction.nonce, '0x3');
    assert.equal(BigInt(sent.unsignedTransaction.gasLimit), gasWithMargin(21000n));
    assert.equal(gasWithMargin(100n), 50130n);
    await assert.rejects(call('stale'), (error: Error & { code?: string }) => {
      assert.equal(error.code, 'TOKEN_REFUSED');
      assert.match(error.message, /HTTP 401/);
      return true;
    });
  } finally {
    provider.destroy();
    await ledger.close();
  }
});

test('A pilot registry call the registry refuses or does not answer is a failure', async () => {
  const refusing = await writableLedger(() => ({
    error: { code: -32000, message: 'Invalid nonce' },
  }));
  const failing = await writableLedger(() => ({ status: 500 }));
  const reverting = await writableLedger(() => ({ result: HASH }), 0);
  const signer = Wallet.createRandom();
  const providers: EbsiLedgerProvider[] = [];
  const call = (ledger: { url: string }) => {
    const provider = new EbsiLedgerProvider(ledger.url, 1337, undefined, { feesFromBlock: true });
    providers.push(provider);
    return sendSignedRegistryTransaction({
      provider,
      signer,
      jsonrpc: ledger.url + '/jsonrpc',
      to: signer.address,
      data: '0x',
      token: 't',
      chainId: 1337,
    });
  };
  try {
    await assert.rejects(call(refusing), /The registry refused the transaction: Invalid nonce/);
    await assert.rejects(call(failing), /The registry's JSON-RPC answered HTTP 500/);
    await assert.rejects(call(reverting), /The registry transaction did not succeed/);
  } finally {
    for (const provider of providers) provider.destroy();
    await refusing.close();
    await failing.close();
    await reverting.close();
  }
});
