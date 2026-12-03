import { Contract, computeAddress, getAddress, hexlify, type Provider } from 'ethers';
import { GOVERNANCE_ABI } from './governance-contract.ts';

/** What the governance contract asks EBSI's registries, and what explains its answers. */
const didRegistryAbi = [
  'function checkController(bytes did, address account) view returns (bool)',
  'function getDidDocument(string did) view returns (string baseDocument, string[] controllers, string[] vMethodIds, tuple(bytes publicKey, bool isSecp256k1, bool revoked)[] vMethods, tuple(string name, string vMethodId, uint256 notBefore, uint256 notAfter, uint256 indexDid)[] relationships)',
];
const issuersRegistryAbi = [
  'function getLatestRevisionAttribute(string did, bytes32 attributeId) view returns (tuple(string did, bytes32 attributeId, bytes attribData, string tao, string rootTao, uint8 issuerType, bytes32 parentAttributeId) attribute)',
];
const issuerTypeTi = 3;
/** The letters of the contract's roles, 1 to its MAX_ROLE: A and B the TI's, the rest cosigners'. */
const roleLetters = 'ABCDEFGH';

/**
 * A role number as its letter.
 * @param role - The contract's role number.
 * @returns The letter, or the number when the contract has no such role.
 */
export const roleLetter = (role: bigint | number) =>
  roleLetters[Number(role) - 1] ?? String(Number(role));

/**
 * A role letter as the contract's number.
 * @param letter - The role letter.
 * @returns The role number.
 * @throws RangeError for a letter that names no role.
 */
export function roleNumber(letter: string) {
  const index = letter.length === 1 ? roleLetters.indexOf(letter) : -1;
  if (index < 0) throw new RangeError('Unknown role: ' + letter);
  return index + 1;
}

/** A key that controls a DID now, and the document that lists it. */
export interface ControllingKey {
  address: string;
  /** The DID whose document lists the key: the DID itself, or one it names as its controller. */
  listedBy: string;
  /** The end of its capabilityInvocation window (Unix seconds). */
  expiresAt: number;
}

/** A key two parties of a TI's decisions hold: the contract gives it one role only. */
export interface SharedKey {
  key: string;
  /** The cosigner whose DID lists the key, and its role. */
  cosigner: string;
  role: string;
  /** Whose key it is too: the TI's, or another cosigner's, listed after this one. */
  owner: 'ti' | 'cosigner';
  ownerDid: string;
  ownerRole: string;
  /**
   * The DID the cosigner's DID names as its controller, when the key is listed there and not in
   * the cosigner's own document; empty otherwise.
   */
  throughController: string;
}

/** One of a TI's stored signer keys, as the DID Registry shows it now. */
export interface SignerStanding {
  address: string;
  role: string;
  /** Whether the DID Registry still lists the key for the TI's DID: only then it holds its role. */
  live: boolean;
  /** When its window ends (Unix seconds); null when it has ended or could not be read. */
  expiresAt: number | null;
}

/** Why the contract counts a TI as not accredited. */
export type AccreditationLoss = 'tao' | 'withdrawn' | 'ended';

/** A TI's keys, cosigners and accreditation as the chain reads them now. */
export interface TiStanding {
  did: string;
  accredited: boolean;
  /**
   * `tao`: the TAO lost its accreditation, so its whole pair winds down. `withdrawn`: the TI's own
   * was revoked. `ended`: the end its TAO stated has come. null while it is accredited.
   */
  loss: AccreditationLoss | null;
  /** The contract's TAO. */
  taoDid: string;
  accreditedUntil: number;
  signers: SignerStanding[];
  cosigners: { did: string; role: string }[];
  /** Keys of the TI or of a cosigner that a cosigner's DID lists too. */
  sharedKeys: SharedKey[];
  /** Roles the TI's keys are stored in but no live key holds. */
  rolesWithoutLiveKey: string[];
}

/**
 * Read who controls a DID in EBSI's DID Registry.
 * @param provider - Ledger reader.
 * @param address - The DID Registry.
 * @returns `controls`, the answer the governance contract acts on, and `keysOf`, what explains it.
 */
export function didControl(provider: Provider, address: string) {
  const registry = new Contract(address, didRegistryAbi, provider);

  /**
   * A DID's document, as far as control over it goes.
   * @param did - The DID.
   * @returns Its controllers and its live capabilityInvocation keys.
   * @throws RPC errors; the registry's refusal for an unknown DID.
   */
  async function documentOf(did: string) {
    const value = await registry.getDidDocument(did);
    const methods = new Map<string, { publicKey: string; isSecp256k1: boolean }>(
      [...value.vMethodIds].map((id: string, index: number) => [id, value.vMethods[index]]),
    );
    const keys: { address: string; expiresAt: number }[] = [];
    for (const relationship of value.relationships) {
      const method = methods.get(relationship.vMethodId);
      if (relationship.name !== 'capabilityInvocation' || !method?.isSecp256k1) continue;
      try {
        keys.push({
          address: computeAddress(hexlify(method.publicKey)),
          expiresAt: Number(relationship.notAfter),
        });
      } catch {
        // Not a point on the curve: no account signs with it.
      }
    }
    return { controllers: [...value.controllers].map(String), keys };
  }

  return {
    /**
     * Whether a key controls a DID now, as the governance contract asks it.
     * @param did - The DID.
     * @param account - The key's address.
     * @returns False for an unknown DID too.
     * @throws RPC errors that are not the registry's refusal.
     */
    async controls(did: string, account: string): Promise<boolean> {
      try {
        return await registry.checkController(
          hexlify(new TextEncoder().encode(did)),
          getAddress(account),
        );
      } catch (error) {
        if ((error as { code?: string }).code === 'CALL_EXCEPTION') return false;
        throw error;
      }
    },
    /**
     * Every key that controls a DID now, through its own document or its controllers'.
     * @param did - The DID.
     * @returns The keys, or undefined when the registry would not tell (an unknown DID, or a
     * registry without the view).
     */
    async keysOf(did: string): Promise<ControllingKey[] | undefined> {
      try {
        const own = await documentOf(did);
        const documents = await Promise.all(
          own.controllers.map(async (controller) =>
            (controller === did ? own : await documentOf(controller)).keys.map((key) => ({
              ...key,
              listedBy: controller,
            })),
          ),
        );
        return documents.flat();
      } catch {
        return undefined;
      }
    },
  };
}

/** Reading control over DIDs. */
export type DidControl = ReturnType<typeof didControl>;

/**
 * The keys a TI's cosigners share with the TI or with each other. The contract refuses a cosigner
 * whose DID lists a TI key, and a TI key a cosigner's DID lists (`CosignerSharesSignerKey`); it
 * cannot refuse what a DID document lists afterwards.
 * @param control - Reader of control over DIDs.
 * @param tiDid - The TI.
 * @param signers - The TI's keys (stored, or about to be added) with their roles.
 * @param cosigners - The cosigners in the contract's order: a key more than one of them lists
 * signs in the role of the first.
 * @returns The shared keys.
 * @throws RPC errors.
 */
export async function sharedKeysOf(
  control: DidControl,
  tiDid: string,
  signers: { address: string; role: string }[],
  cosigners: { did: string; role: string }[],
): Promise<SharedKey[]> {
  const listed = await Promise.all(cosigners.map((cosigner) => control.keysOf(cosigner.did)));
  const through = (index: number, address: string) => {
    const keys = listed[index]?.filter((key) => key.address === address) ?? [];
    return !keys.length || keys.some((key) => key.listedBy === cosigners[index].did)
      ? ''
      : keys[0].listedBy;
  };
  const shared: SharedKey[] = [];
  for (const [index, cosigner] of cosigners.entries()) {
    for (const signer of signers) {
      const address = getAddress(signer.address);
      if (!(await control.controls(cosigner.did, address))) continue;
      shared.push({
        key: address,
        cosigner: cosigner.did,
        role: cosigner.role,
        owner: 'ti',
        ownerDid: tiDid,
        ownerRole: signer.role,
        throughController: through(index, address),
      });
    }
    // The first cosigner whose DID lists a key gives it its role.
    for (const key of listed[index] ?? [])
      for (let other = index + 1; other < cosigners.length; other++)
        if (
          listed[other]?.some((theirs) => theirs.address === key.address) &&
          !shared.some((found) => found.key === key.address && found.cosigner === cosigner.did)
        )
          shared.push({
            key: key.address,
            cosigner: cosigner.did,
            role: cosigner.role,
            owner: 'cosigner',
            ownerDid: cosigners[other].did,
            ownerRole: cosigners[other].role,
            throughController: through(index, key.address),
          });
  }
  return shared;
}

/**
 * Read a TI's keys, cosigners and accreditation as the chain sees them now: which of its stored
 * keys still hold their role and until when, whether a cosigner's DID lists a key that is not its
 * own, and whether and why the TI no longer counts as accredited.
 * @param provider - Ledger reader.
 * @param governance - The TI's TAO's governance contract.
 * @param tiId - The TI's id on it.
 * @returns The TI's standing.
 * @throws RPC errors; `UnknownTi` for a TI not set up on the contract.
 */
export async function readTiStanding(
  provider: Provider,
  governance: string,
  tiId: string,
): Promise<TiStanding> {
  const reader = new Contract(governance, GOVERNANCE_ABI, provider);
  const [ti, accredited, didRegistry, taoDid] = await Promise.all([
    reader.getTi(tiId),
    reader.isAccredited(tiId),
    reader.didRegistry(),
    reader.taoDid(),
  ]);
  const did = String(ti.did);
  const control = didControl(provider, didRegistry);
  const stored: string[] = [...ti.signers];
  const [roles, keys] = await Promise.all([
    Promise.all(stored.map((address) => reader.roleOf(tiId, address))),
    control.keysOf(did),
  ]);
  const signers = stored.map((address, index): SignerStanding => {
    const live = Number(roles[index]) !== 0;
    const windows = (keys ?? []).filter((key) => key.address === address);
    return {
      address,
      role: roleLetter(ti.roles[index]),
      live,
      expiresAt:
        live && windows.length ? Math.max(...windows.map((window) => window.expiresAt)) : null,
    };
  });
  const cosigners = [...ti.cosigners].map((cosigner: { did: string; role: bigint }) => ({
    did: String(cosigner.did),
    role: roleLetter(cosigner.role),
  }));
  const liveRoles = new Set(signers.filter((signer) => signer.live).map((signer) => signer.role));
  return {
    did,
    accredited: Boolean(accredited),
    loss: accredited ? null : await lossOf(provider, reader, did, String(ti.attributeId)),
    taoDid: String(taoDid),
    accreditedUntil: Number(ti.accreditedUntil ?? 0),
    signers,
    cosigners,
    sharedKeys: await sharedKeysOf(control, did, signers, cosigners),
    rolesWithoutLiveKey: [...new Set(signers.map((signer) => signer.role))]
      .filter((role) => !liveRoles.has(role))
      .sort(),
  };
}

/**
 * Why a TI no longer counts as accredited: the registry says so of the TI itself, its TAO's chain
 * is broken, or its end has come.
 * @param provider - Ledger reader.
 * @param reader - The governance contract.
 * @param did - The TI's DID.
 * @param attributeId - Its attribute on the contract.
 * @returns The cause.
 * @throws RPC errors.
 */
async function lossOf(
  provider: Provider,
  reader: Contract,
  did: string,
  attributeId: string,
): Promise<AccreditationLoss> {
  // The registry still accredits it: only the end its TAO stated remains.
  if (await reader.isActiveTi(did, attributeId)) return 'ended';
  try {
    const registry = new Contract(await reader.issuersRegistry(), issuersRegistryAbi, provider);
    const attribute = await registry.getLatestRevisionAttribute(did, attributeId);
    // A TI's attribute keeps its type when its TAO's is revoked: the chain above it is broken.
    return Number(attribute.issuerType) === issuerTypeTi &&
      attribute.tao === (await reader.taoDid())
      ? 'tao'
      : 'withdrawn';
  } catch (error) {
    if ((error as { code?: string }).code === 'CALL_EXCEPTION') return 'withdrawn';
    throw error;
  }
}
