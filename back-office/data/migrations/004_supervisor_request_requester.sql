-- A TAO asks its own TIs to suspend or revoke a licence, as the RootTAO asks any TI. Who asked
-- decides who is told of the TI's answer.
ALTER TABLE supervisor_requests
    ADD COLUMN requester_kind text NOT NULL DEFAULT 'rtao' CHECK (requester_kind IN ('rtao', 'tao'));
COMMENT ON COLUMN supervisor_requests.requester_kind IS
    'rtao: the RootTAO asked, about any TI; tao: the TI''s own TAO asked.';
