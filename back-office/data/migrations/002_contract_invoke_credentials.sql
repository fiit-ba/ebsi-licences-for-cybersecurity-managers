-- On EBSI's Core API v1 a contract's deployer (for a TAO's pair, the TAO) issues the
-- VerifiableAuthorisationToInvoke that lets a DID call it, naming the contracts it covers in
-- credentialSubject.contractAddress. An organization therefore holds one per contract (or one
-- naming several, stored under each), and presents the one for the contract a transaction calls,
-- under a `ledger:invoke:<contract>` token. accredited_organizations.ebsi_invoke_credential stays
-- the authorisation for every Trusted Contract the development Support Office issues.
CREATE TABLE organization_invoke_credentials (
    organization_id uuid NOT NULL REFERENCES accredited_organizations(id) ON DELETE RESTRICT,
    contract text NOT NULL CHECK (contract ~ '^0x[0-9a-f]{40}$'),
    credential text NOT NULL CHECK (length(credential) <= 16384),
    valid_until timestamptz,
    stored_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, contract)
);
COMMENT ON TABLE organization_invoke_credentials IS
    'VerifiableAuthorisationToInvoke per organization and contract (lower-case address), issued by the contract''s deployer. Public; no private material.';
