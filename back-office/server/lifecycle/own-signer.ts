import { Contract, keccak256, toUtf8Bytes, type Provider } from 'ethers';

const registryAbi = ['function governance() view returns (address)'];
const governanceAbi = [
  'function requireOwnSigner(bytes32 tiId, address account) view',
  'function requireActiveOwnSigner(bytes32 tiId, address account) view',
  'error NotAnOwnSigner()',
  'error TiNotActive()',
  'error UnknownTi()',
];

/** The governance contract refuses the key for what only the TI's own keys do. */
export class OwnSignerRefused extends Error {
  readonly reason: string;
  /**
   * Describe the refusal with the contract's error name.
   * @param reason - `NotAnOwnSigner`, `TiNotActive` or `UnknownTi`.
   * @param message - Public explanation.
   */
  constructor(reason: string, message: string) {
    super(message);
    this.reason = reason;
  }
}

const messages: Record<string, string> = {
  NotAnOwnSigner:
    "The key is not one of the TI's own signer keys, or the DID Registry no longer lists it for " +
    "the TI's DID. A cosigner's key (the supervisory authority's) signs and vetoes only.",
  TiNotActive: 'The TI is not accredited on the governance contract now.',
  UnknownTi: "The TI is not set up on its TAO's governance contract yet.",
};

/**
 * Ask the governance contract, before signing, whether a key may act alone for a TI: register a
 * certificate (`requireActiveOwnSigner`, which also asks for the TI's accreditation) or suspend
 * one at once (`requireOwnSigner`, which works after the TI lost its accreditation, so it can
 * still withdraw its certificates). Only one of the TI's own keys may, never a cosigner's.
 * @param provider - Read provider.
 * @param registry - The certificate registry the call goes to; it names its governance.
 * @param issuerDid - The TI.
 * @param account - The signing key's address.
 * @param active - Whether the TI must be accredited too (registration).
 * @returns Completion when the contract accepts the key.
 * @throws OwnSignerRefused with the contract's reason; RPC errors.
 */
export async function requireOwnKey(
  provider: Provider,
  registry: string,
  issuerDid: string,
  account: string,
  active: boolean,
) {
  const governance = await new Contract(registry, registryAbi, provider).governance();
  const reader = new Contract(governance, governanceAbi, provider);
  try {
    await reader
      .getFunction(active ? 'requireActiveOwnSigner' : 'requireOwnSigner')
      .staticCall(keccak256(toUtf8Bytes(issuerDid)), account);
  } catch (error) {
    const name = (error as { revert?: { name?: string } }).revert?.name;
    if (name && Object.hasOwn(messages, name)) throw new OwnSignerRefused(name, messages[name]);
    throw error;
  }
}
