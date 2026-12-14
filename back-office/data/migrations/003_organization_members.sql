-- A TI's own people beside the account it registered with: the TI's account creates their
-- accounts and gives each of them role A or B, without the installation's administrator. A member
-- belongs to one organization and votes in a body role for that TI only; the account the
-- organization registered with stays accredited_organizations.account_id.
CREATE TABLE organization_members (
    account_id integer PRIMARY KEY REFERENCES operator_accounts(id) ON DELETE CASCADE,
    organization_id uuid NOT NULL REFERENCES accredited_organizations(id) ON DELETE CASCADE,
    added_by integer REFERENCES operator_accounts(id) ON DELETE SET NULL,
    added_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX organization_members_organization ON organization_members (organization_id);
COMMENT ON TABLE organization_members IS
    'Accounts an organization''s own account created for its people. Their A or B role counts for that organization''s TI only.';
