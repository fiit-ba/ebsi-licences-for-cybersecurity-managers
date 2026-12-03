import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { VerificationRegistryError, verificationRegistry } from './registry.ts';

const tir = 'https://registry.example/tir';
const schema = 'https://registry.example/tsr/schemas/licence';
const types = ['VerifiableCredential', 'VerifiableAttestation', 'CybersecurityManagerLicence'];

test('a licence is judged by the accreditation it names, not by one its issuer had before', async () => {
  const keys = new Map<string, { jwk: object; sign: (payload: object) => Promise<string> }>();
  for (const did of ['zSupport', 'zRoot', 'zFirstTao', 'zSecondTao', 'zTi', 'zOtherTi'].map(
    (name) => 'did:ebsi:' + name,
  )) {
    const pair = await generateKeyPair('ES256', { extractable: true });
    keys.set(did, {
      jwk: await exportJWK(pair.publicKey),
      sign: (vc) =>
        new SignJWT({ vc: { issuer: did, issuanceDate: '2026-01-01T00:00:00Z', ...vc } })
          .setProtectedHeader({ alg: 'ES256', kid: did + '#key' })
          .setIssuer(did)
          .sign(pair.privateKey),
    });
  }
  const at = (did: string, id: string) => `${tir}/issuers/${did}/attributes/${id}`;
  const accreditation = (by: string, subject: string, type: string, parent?: string) =>
    keys.get(by)!.sign({
      type: ['VerifiableCredential', 'VerifiableAttestation', type],
      credentialSubject: { id: subject, accreditedFor: [{ schemaId: schema, types }] },
      ...(parent ? { termsOfUse: { type: 'IssuanceCertificate', id: parent } } : {}),
    });
  const [support, root, first, second, ti, other] = [...keys.keys()];
  const toAttest = 'VerifiableAccreditationToAttest';
  const toAccredit = 'VerifiableAccreditationToAccredit';
  const attributes: Record<string, { body: string; issuerType: string; tao: string }> = {
    [at(root, '0x1')]: {
      body: await accreditation(support, root, 'VerifiableAuthorisationForTrustChain'),
      issuerType: 'RootTAO',
      tao: root,
    },
    [at(first, '0x1')]: {
      body: await accreditation(root, first, toAccredit, at(root, '0x1')),
      issuerType: 'TAO',
      tao: root,
    },
    [at(second, '0x1')]: {
      body: await accreditation(root, second, toAccredit, at(root, '0x1')),
      issuerType: 'TAO',
      tao: root,
    },
    // Accredited by the first TAO, withdrawn, then taken over by the second.
    [at(ti, '0x1')]: { body: '', issuerType: 'Revoked', tao: first },
    [at(ti, '0x2')]: {
      body: await accreditation(second, ti, toAttest, at(second, '0x1')),
      issuerType: 'TI',
      tao: second,
    },
  };
  let down = '';
  const walk = async (named?: string | object) => {
    const registry = verificationRegistry({
      didr: 'https://registry.example/didr',
      tir,
      tsr: 'https://registry.example/tsr',
      roots: [support],
      async fetchRegistry(input) {
        const url = String(input).split('?')[0];
        if (down && url.startsWith(down)) return new Response(null, { status: 503 });
        if (attributes[url])
          return Response.json({ did: url.split('/')[5], attribute: attributes[url] });
        const did = decodeURIComponent(url.split('/').at(-1)!);
        if (url.includes('/didr/') && keys.has(did))
          return Response.json({
            id: did,
            verificationMethod: [
              { id: did + '#key', controller: did, publicKeyJwk: keys.get(did)!.jwk },
            ],
            assertionMethod: [did + '#key'],
          });
        const issuer = url.split('/')[5];
        const items = Object.keys(attributes)
          .filter((href) => href.startsWith(`${tir}/issuers/${issuer}/`))
          .map((href) => ({ href }));
        if (!items.length || /0x/.test(url)) return new Response(null, { status: 404 });
        return url.endsWith('/attributes')
          ? Response.json({ items })
          : Response.json({ did: issuer, attributes: `${tir}/issuers/${issuer}/attributes` });
      },
    });
    const chain: { did: string; role: string; accredited_by: string | null }[] = [];
    const terms = typeof named === 'string' ? { type: 'IssuanceCertificate', id: named } : named;
    await registry.trust(ti, terms, schema, types, Date.now(), chain);
    return chain.map((step) => step.did);
  };

  // Its licences under the second TAO's accreditation stand, in either shape of termsOfUse.
  const trusted = [ti, second, root, support];
  assert.deepEqual(await walk(at(ti, '0x2')), trusted);
  assert.deepEqual(await walk([{ id: at(ti, '0x2') }]), trusted);
  // Those under the withdrawn one do not.
  await assert.rejects(walk(at(ti, '0x1')), {
    state: 'UNTRUSTED_ISSUER',
    message: `The accreditation of ${ti} was revoked`,
  });
  // A licence that names none, or one the registry does not have, is judged by all the issuer has.
  for (const named of [undefined, at(ti, '0x9'), 'https://other.example/attributes/0x2'])
    await assert.rejects(walk(named), { state: 'UNTRUSTED_ISSUER', message: /was revoked$/ });
  // An outage is not an answer: nothing else is looked through instead.
  down = at(ti, '0x2');
  await assert.rejects(walk(at(ti, '0x2')), VerificationRegistryError);
  down = '';

  // Another issuer's accreditation does not serve, nor one reserved and not filled in yet.
  await assert.rejects(walk(at(second, '0x1')), { state: 'UNTRUSTED_ISSUER' });
  const accredited = attributes[at(ti, '0x2')];
  attributes[at(ti, '0x2')] = { ...accredited, body: '' };
  await assert.rejects(walk(at(ti, '0x2')), {
    message: /holds no VerifiableAccreditationToAttest/,
  });
  // The holder of an attribute fills it in: not with an accreditation another TAO withdrew.
  attributes[at(ti, '0x2')] = {
    ...accredited,
    body: await accreditation(first, ti, toAttest, at(first, '0x1')),
  };
  await assert.rejects(walk(at(ti, '0x2')), {
    message: /holds no VerifiableAccreditationToAttest/,
  });
  // Nor does its accreditation kept in another TI's attribute after its own was withdrawn.
  attributes[at(ti, '0x2')] = { ...accredited, body: '', issuerType: 'Revoked' };
  attributes[at(other, '0x1')] = accredited;
  await assert.rejects(walk(at(other, '0x1')), {
    message: /holds no VerifiableAccreditationToAttest/,
  });
  // A TAO without its accreditation takes its TIs' licences along.
  attributes[at(ti, '0x2')] = accredited;
  attributes[at(second, '0x1')] = { body: '', issuerType: 'Revoked', tao: root };
  await assert.rejects(walk(at(ti, '0x2')), {
    message: `The accreditation of ${second} was revoked`,
  });
});
