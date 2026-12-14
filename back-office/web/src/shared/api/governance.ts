// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { backendRequest } from './client.ts';

/**
 * What this console may vote with on the governance contract: the role keys
 * the backend may sign with on an operator's behalf.
 * @returns The enabled state, permitted roles, role addresses, each TI's cosigner roles the
 * operator votes in, and current backend policy bounds.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function governanceRoles() {
  return backendRequest('/registry/governance/roles/');
}

/**
 * Vote on an on-chain proposal with a KMS-backed role key: a TI's A or B, or a cosigner's.
 * @param proposalId - Ledger status-proposal identifier.
 * @param vote - Existing sign, execute, cancel, expire or propose operation.
 * @param role - Existing signer role identifier.
 * @param contract - The governance contract the proposal is on: each TAO has its own.
 * @returns The existing vote response, including approval and submitted transaction details.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function governanceVote(proposalId, vote, role, contract = undefined) {
  return backendRequest('/registry/governance/vote/', {
    method: 'POST',
    body: { proposal_id: String(proposalId), vote, role, ...(contract ? { contract } : {}) },
  });
}

/**
 * Open, co-sign, execute or veto a change to the contract's rules with a role key.
 * @param body - Existing JSON request body.
 * @returns The existing submitted rule-change vote or proposal response.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function governanceAdmin(body) {
  return backendRequest('/registry/governance/admin/', { method: 'POST', body });
}

/**
 * Ask what the back-office would say to opening or co-signing a rule change.
 * @param body - Existing JSON request body.
 * @returns The existing allowed/refused verdict and supervisory co-signing requirements.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function governanceCheck(body) {
  return backendRequest('/registry/governance/admin/check/', { method: 'POST', body });
}

/**
 * The TI's own people and the role each votes in, as the TI's own account manages them.
 * @returns The TI and its people.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function tiPeople() {
  return backendRequest('/registry/governance/people/');
}

/**
 * Create an account for one of the TI's people, or change one's role or active state.
 * @param body - {action: 'create', username, email, password, role} or
 * {action: 'update', account_id, role?, active?}.
 * @returns The TI and its people after the change.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function changeTiPeople(body) {
  return backendRequest('/registry/governance/people/', { method: 'POST', body });
}

/**
 * The TI's A and B keys: the one that signs in each role, a new one waiting to replace it, and
 * what the TI's DID document and the contract say of each.
 * @returns The TI, whether the operator manages it, and its keys.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function tiKeys() {
  return backendRequest('/registry/governance/keys/');
}

/**
 * Make a new A or B key for the TI in KMS, or discard one that waits.
 * @param body - {action: 'create', role} or {action: 'discard', kid}.
 * @returns The TI's keys after the change.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function changeTiKeys(body) {
  return backendRequest('/registry/governance/keys/', { method: 'POST', body });
}
