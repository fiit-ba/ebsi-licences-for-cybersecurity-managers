/** Distinct signing purposes with independent key material and DID relationships. */
export type SigningPurpose = keyof typeof signingPurposes;

export const signingPurposes = {
  credential_signing: { curve: 'P-256', relationship: 'assertionMethod' },
  did_authentication: { curve: 'P-256', relationship: 'authentication' },
  ledger_transactions: { curve: 'secp256k1', relationship: 'capabilityInvocation' },
  timestamp_transactions: { curve: 'secp256k1', relationship: 'capabilityInvocation' },
} as const;

/**
 * A TI's A and B keys on the governance contract (component 10.2): secp256k1 keys of its own DID,
 * listed for capabilityInvocation, each used for nothing else.
 */
export const governancePurposes = {
  governance_role_a: { curve: 'secp256k1', relationship: 'capabilityInvocation' },
  governance_role_b: { curve: 'secp256k1', relationship: 'capabilityInvocation' },
} as const;

/** Every purpose a key ceremony prepares a key for, with its curve and DID relationship. */
export const keyPurposes = { ...signingPurposes, ...governancePurposes } as const;
/** A purpose a key ceremony prepares a key for. */
export type KeyPurpose = keyof typeof keyPurposes;

/** Public signing-key history, excluding KMS locators and all private material. */
export interface SigningKeyView {
  key_id: string;
  organization_id: string;
  purpose: KeyPurpose;
  curve: 'P-256' | 'secp256k1';
  state: 'pending' | 'active' | 'retired';
  public_jwk: { kty: 'EC'; crv: 'P-256' | 'secp256k1'; x: string; y: string };
  created_at: Date | null;
  activated_at: Date | null;
  retired_at: Date | null;
}
