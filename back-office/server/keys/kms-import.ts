import { constants, createPublicKey, publicEncrypt, type KeyObject } from 'node:crypto';
import {
  CreateKeyCommand,
  GetParametersForImportCommand,
  GetPublicKeyCommand,
  ImportKeyMaterialCommand,
  ListResourceTagsCommand,
  paginateListKeys,
  type KMSClient,
} from '@aws-sdk/client-kms';

/**
 * Bring an existing EC private key into KMS as a signing key (`Origin: EXTERNAL`), for an
 * installation whose organizations registered their DIDs on EBSI with keys made outside the
 * back-office. The key material is wrapped with KMS's import public key; it is never stored or
 * logged here. A key imported once is found again by its tag and not imported twice.
 *
 * @param kms - KMS client allowed to create and import keys.
 * @param privateKey - The private key.
 * @param label - Stable tag value naming the key (organization and purpose), for finding it again.
 * @returns The KMS key ARN.
 * @throws KMS errors; Error when KMS holds another key under the label or the import does not
 * yield the same public key.
 */
export async function importSigningKey(kms: KMSClient, privateKey: KeyObject, label: string) {
  const jwk = privateKey.export({ format: 'jwk' }) as { crv?: string };
  const spec =
    jwk.crv === 'P-256' ? 'ECC_NIST_P256' : jwk.crv === 'secp256k1' ? 'ECC_SECG_P256K1' : undefined;
  if (!spec) throw new Error('Only P-256 and secp256k1 keys sign for the back-office.');
  const expected = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });

  for await (const page of paginateListKeys({ client: kms }, {}))
    for (const key of page.Keys ?? []) {
      const tags = await kms.send(new ListResourceTagsCommand({ KeyId: key.KeyId }));
      if (!tags.Tags?.some((tag) => tag.TagKey === 'plr-imported' && tag.TagValue === label))
        continue;
      const found = await kms.send(new GetPublicKeyCommand({ KeyId: key.KeyId }));
      if (!found.PublicKey || !Buffer.from(found.PublicKey).equals(expected))
        throw new Error(`KMS holds another key imported as ${label}.`);
      return found.KeyId!;
    }

  const created = await kms.send(
    new CreateKeyCommand({
      KeySpec: spec,
      KeyUsage: 'SIGN_VERIFY',
      Origin: 'EXTERNAL',
      Description: `Imported signing key: ${label}`,
      Tags: [{ TagKey: 'plr-imported', TagValue: label }],
    }),
  );
  const keyId = created.KeyMetadata?.Arn;
  if (!keyId) throw new Error('KMS created no key.');
  const parameters = await kms.send(
    new GetParametersForImportCommand({
      KeyId: keyId,
      WrappingAlgorithm: 'RSAES_OAEP_SHA_256',
      WrappingKeySpec: 'RSA_2048',
    }),
  );
  if (!parameters.PublicKey || !parameters.ImportToken)
    throw new Error('KMS gave no import parameters.');
  const wrapped = publicEncrypt(
    {
      key: createPublicKey({ key: Buffer.from(parameters.PublicKey), format: 'der', type: 'spki' }),
      padding: constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    privateKey.export({ format: 'der', type: 'pkcs8' }),
  );
  await kms.send(
    new ImportKeyMaterialCommand({
      KeyId: keyId,
      ImportToken: parameters.ImportToken,
      EncryptedKeyMaterial: wrapped,
      ExpirationModel: 'KEY_MATERIAL_DOES_NOT_EXPIRE',
    }),
  );
  const imported = await kms.send(new GetPublicKeyCommand({ KeyId: keyId }));
  if (!imported.PublicKey || !Buffer.from(imported.PublicKey).equals(expected))
    throw new Error('KMS does not hold the imported key.');
  return keyId;
}
