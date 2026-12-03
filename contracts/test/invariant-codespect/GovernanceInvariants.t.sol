pragma solidity 0.8.26;

import {IGovernanceTypes} from "../../contracts/interfaces/IGovernanceTypes.sol";
import {InvariantBase} from "./InvariantBase.sol";
import "./World.sol";

/**
 * Stateful fuzzing of CertificateGovernance + CertificateRegistry: the main
 * variant, as the repository deploys it. TI one runs config/pilot.json (rule
 * changes apply at quorum), TI two config/production.json (rule changes wait
 * 24h), both with role A and B keys and the supervisory authority as
 * cosigner (role C).
 *
 *   forge test --match-path 'test/invariant-codespect/*'                # all variants
 *   forge test --match-contract GovernanceInvariantsTest -vv            # + action stats
 *   FUZZ_KNOWN_ISSUES=true forge test --match-path 'test/invariant-codespect/*'  # + known findings
 *
 * Each check is its own invariant here. The other worlds are in
 * Variants.t.sol. `invariant_KNOWN_findings` reproduces four findings of
 * the audit report and only asserts with FUZZ_KNOWN_ISSUES=true (all four
 * are fixed at the final commit, so it holds there too).
 */
contract GovernanceInvariantsTest is InvariantBase {
    function _specs() internal view override returns (TiSpec[2] memory specs) {
        (specs[0].signers, specs[0].roles) = _signers2(k.a1, 1, k.b1, 2);
        specs[0].cosigners = _cosigner(D_SUP, 3);
        (specs[0].policies, specs[0].ttl) = _fromFile("config/pilot.json");
        (specs[1].signers, specs[1].roles) = _signers2(k.a2, 1, k.b2, 2);
        specs[1].cosigners = _cosigner(D_SUP, 3);
        (specs[1].policies, specs[1].ttl) = _fromFile("config/production.json");
    }

    function invariant_recordsChangeOnlyAsDocumented() public view {
        _checkRecords();
    }

    function invariant_accessAndImmutables() public view {
        _checkAccess();
    }

    function invariant_contractAgreesWithTheModel() public view {
        _checkModelAgreement();
    }

    function invariant_rolesFollowTheDidRegistry() public view {
        _checkRoles();
    }

    function invariant_configurationStaysSatisfiableAndOwned() public view {
        _checkConfiguration();
    }

    function invariant_ballotLifecycle() public view {
        _checkBallots();
    }

    function invariant_eventsAndAuditVerification() public view {
        _checkEventsAndAudit();
    }

    // ---- Candidate new findings: implied by the design, not stated ----

    function invariant_NEW_taoHoldsNoRoleInATi() public view {
        _checkTaoHoldsNoRole();
    }

    function invariant_FIX_cosignersNeverDecideAlone() public view {
        _checkCosignersApart();
    }

    function invariant_NEW_timelockFixedAtQuorum() public view {
        _checkTimelockFixedAtQuorum();
    }

    function invariant_NEW_signaturesKeepTheirRole() public view {
        _checkSignaturesKeepTheirRole();
    }

    function invariant_NEW_vetoHeldThroughTimelock() public view {
        _checkVetoHeldThroughTimelock();
    }

    function invariant_NEW_suspendNowOnlyByTheIssuingTi() public view {
        _checkSuspendNowOnlyByTheTi();
    }

    function invariant_NEW_reachedQuorumStaysExecutable() public view {
        _checkQuorumStaysExecutable();
    }

    function invariant_NEW_deaccreditedTisLicencesStayRevocable() public view {
        _checkDeaccreditedRevocable();
    }

    function invariant_NEW_registerOnlyByTheIssuingTi() public view {
        _checkRegisterOnlyByTheTi();
    }

    function invariant_NEW_auditTrailShowsTheQuorum() public view {
        _checkAuditTrail();
    }

    function invariant_NEW_noRuleChangeByOneRole() public view {
        _checkNoSingleRoleRuleChange();
    }

    function invariant_NEW_signersNotBlockedByUnstoppableProposals() public view {
        _checkNotBlocked();
    }

    function invariant_NEW_taoDoesNotDisarmAVetoInATimelock() public view {
        _checkTaoDoesNotDisarmVeto();
    }

    function invariant_DOC_noSingleKeyDecides() public view {
        _checkNoSingleKeyDecides();
    }

    function invariant_DOC_ruleChangesAtLeastAsStrict() public view {
        _checkRuleChangesAtLeastAsStrict();
    }

    function invariant_DOC_effectiveStatusFollowsItsRule() public view {
        _checkEffectiveStatus();
    }

    function invariant_DOC_approvalCanBeCarriedOut() public view {
        _checkApprovalCanBeCarriedOut();
    }

    function invariant_DOC_expiredStaysExpired() public view {
        _checkExpiredStaysExpired();
    }

    function invariant_DOC_lifetimeNeverPastTheCap() public view {
        _checkLifetimeCap();
    }

    function invariant_DOC_reasonsRequired() public view {
        _checkReasons();
    }

    function invariant_DOC_statusKeysComputedOnChain() public view {
        _checkStatusKeys();
    }

    function invariant_DOC_storageNamespaces() public view {
        _checkStorageNamespaces();
    }

    /// Four audit findings in one campaign (the message names the finding).
    /// Asserts only with FUZZ_KNOWN_ISSUES=true.
    function invariant_KNOWN_findings() public view {
        _checkKnown(handler.K_TIMELOCK());
        _checkKnown(handler.K_STALE_REINSTATE());
        _checkKnown(handler.K_SETGOV_NO_DID());
        _checkKnown(handler.K_TRANSFER_NO_DID());
    }
}
