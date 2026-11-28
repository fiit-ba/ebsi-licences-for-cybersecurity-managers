// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { backendRequest } from './client.ts';

/**
 * The signed-in operator's governance alerts: what the watcher read on the governance contracts
 * (a cosigner change, a lapsed signature, an approval about to lapse…), what case delivery saw
 * (a vetoed or expired decision) and the supervisory authority's requests, each within the
 * operator's organization's scope.
 * @param all - Whether to include the acknowledged ones.
 * @returns The alerts, newest first, and how many are unacknowledged (`open`).
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function listAlerts(all = false) {
  return backendRequest(`/registry/alerts/${all ? '?all=1' : ''}`);
}

/**
 * Mark alerts as read.
 * @param ids - The alerts.
 * @returns How many were acknowledged now.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function acknowledgeAlerts(ids: string[]) {
  return backendRequest('/registry/alerts/acknowledge/', { method: 'POST', body: { ids } });
}

/**
 * A TI's cosigners and what changing them would end now: its open proposals and rule changes,
 * approved revocations included. Only the TI's TAO may ask.
 * @param ti - The TI's organization id.
 * @returns The TI, its cosigners, the supervisory authority's DID and the ending lists.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function cosignerPreview(ti: string) {
  return backendRequest(`/registry/cosigners/?ti=${encodeURIComponent(ti)}`);
}

/**
 * Change a TI's cosigners with the TAO's key, confirming how many proposals and rule changes the
 * change ends. A different count than the back-office reads now is refused (`EndingChanged`).
 * @param payload - `{ ti, cosigners: [{ did, role }], confirm_ending: { proposals, rule_changes } }`.
 * @returns The transaction hash and what it ended.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function changeCosigners(payload: unknown) {
  return backendRequest('/registry/cosigners/', { method: 'POST', body: payload });
}

/**
 * The supervisory authority's requests to the TIs in the operator's scope, open ones first.
 * @returns The requests with their case's progress.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function listSupervisorRequests() {
  return backendRequest('/registry/supervisor-requests/');
}

/**
 * Ask the TI that issued a certificate to suspend or revoke it (the supervisory authority only).
 * @param payload - `{ credential_id, action, reason_code, reason_note }`.
 * @returns The request.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function requestDecision(payload: unknown) {
  return backendRequest('/registry/supervisor-requests/', { method: 'POST', body: payload });
}

/**
 * Open a case from the supervisory authority's request (the TI's status manager).
 * @param requestId - The request.
 * @returns The case.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function openSupervisorRequest(requestId: string) {
  return backendRequest('/registry/supervisor-requests/open/', {
    method: 'POST',
    body: { request_id: requestId },
  });
}

/**
 * Decline the supervisory authority's request, saying why (the TI's status manager).
 * @param requestId - The request.
 * @param note - Why.
 * @returns The answered request.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function declineSupervisorRequest(requestId: string, note: string) {
  return backendRequest('/registry/supervisor-requests/decline/', {
    method: 'POST',
    body: { request_id: requestId, note },
  });
}

/**
 * Put a vetoed ledger revocation to the governance contract again: the revocation that follows
 * the record of a certificate revoked before it was collected.
 * @param credentialId - The certificate.
 * @returns The new case.
 * @throws Backend refusal, request timeout or network errors from the existing request client.
 */
export function reopenLedgerRevocation(credentialId: string) {
  return backendRequest('/registry/ledger-revocation/', {
    method: 'POST',
    body: { credential_id: credentialId },
  });
}
