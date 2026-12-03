import type { StatusAction } from './certificate-status.ts';

/** Open status request summarized for the operator's sign-in notice. */
export interface OperatorNotification {
  proposal_id: string;
  credential_id: string;
  reference: string;
  issuer: string;
  action: StatusAction;
  proposed_by: string;
  proposed_at: string;
  approved: boolean;
  onchain_proposal_id: string | null;
  onchain_state: string;
  can_approve: boolean;
}

/** Newest ten visible requests and counts over the complete visible open set. */
export interface OperatorNotifications {
  items: OperatorNotification[];
  total: number;
  waiting: number;
}

/** What a governance alert is about. */
export type GovernanceAlertKind =
  | 'cosigners_changed'
  | 'supervisor_not_cosigner'
  | 'signature_lapsed'
  | 'signature_restored'
  | 'approval_lapsing'
  | 'loosening_proposed'
  | 'case_vetoed'
  | 'case_expired'
  | 'case_executed'
  | 'orphan_closed'
  | 'accreditation_ending'
  | 'accreditation_lost'
  | 'signer_key_expiring'
  | 'signer_key_lapsed'
  | 'cosigner_key_shared'
  | 'signature_role_mismatch'
  | 'proposal_blocked'
  | 'supervisor_request'
  | 'supervisor_request_answered'
  | 'gas_above_budget';

/** Who an alert is for: the TI's operators, its TAO's, the supervisory authority. */
export type GovernanceAlertAudience = 'ti' | 'tao' | 'supervisor';

/** One alert as the console shows it; `detail` holds public chain facts only. */
export interface GovernanceAlert {
  id: string;
  kind: GovernanceAlertKind;
  organization_id: string | null;
  organization: string;
  audience: GovernanceAlertAudience[];
  detail: Record<string, unknown>;
  raised_at: string;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
}
