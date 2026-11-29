# Web console: screen inventory

146 screens and states captured (26 of them with simulated server answers); 2 groups not captured.

Taken 2026-11-28 with the project's Playwright at 1280×860 against `http://localhost:5173`.

| Area | Screen / state | How to reach it | Image | Covered |
| --- | --- | --- | --- | --- |
| Signing in | Slovak is the default language | Open the console | 00-sign-in-slovak.png | yes |
| Signing in | Sign in | Open the console, choose EN | 01-sign-in.png | yes |
| Signing in | Empty fields | Press Sign in with nothing filled in | 02-sign-in-empty.png | yes |
| Signing in | Wrong user name or password | Enter a wrong password | 03-sign-in-wrong.png | yes |
| Signing in | Requests waiting for you | Sign in while status changes are open | 09-sign-in-notices.png | yes |
| Signing in | Session expired | Stay inactive for 15 minutes | 10-session-expired.png | yes |
| Signing in | Too many attempts | Repeated sign-in tries | 135m-sign-in-too-many.png | yes (simulated) |
| Signing in | Loading your profile | Right after signing in | 132m-profile-loading.png | yes (simulated) |
| Signing in | A page failed to display | An unexpected error | 133m-page-error.png | yes (simulated) |
| Signing in | Console in Slovak | Use SK / EN at the bottom of the side menu | 12-console-slovak.png | yes |
| Signing in | Blockchain unavailable | The ledger cannot be reached | 11-blockchain-unavailable.png | yes (simulated) |
| Registering an organisation | Registration form | Sign-in screen → Registration | 04-registration.png | yes |
| Registering an organisation | Passwords differ | Type two different passwords | 05-registration-mismatch.png | yes |
| Registering an organisation | Password too weak | Valid invitation, weak password | 06-registration-weak-password.png | yes |
| Registering an organisation | Invitation not valid | Wrong, used or expired code | 07-registration-bad-invitation.png | yes |
| Registering an organisation | Registered | Valid invitation and strong password | 08-registration-success.png | yes |
| Password recovery | Ask for a link | Open /password_reset/ | 13-password-reset-request.png | yes |
| Password recovery | Recovery switched off | Send the form on an installation without e-mail | 14-password-reset-unavailable.png | yes |
| Password recovery | Link sent | Send the form | 15-password-reset-sent.png | yes (simulated) |
| Password recovery | Link invalid or expired | Open a bad link | 16-password-reset-link-invalid.png | yes |
| Password recovery | Choose a new password | Open the link from the e-mail | 17-password-reset-new.png | yes (simulated) |
| Password recovery | Passwords differ | Type two different passwords | 18-password-reset-mismatch.png | yes (simulated) |
| Password recovery | Password changed | Submit matching passwords | 19-password-reset-complete.png | yes (simulated) |
| Roles and the side menu | An account with no role | Sign in with an account in no group | 111-console-no-role.png | yes |
| Issuing a certificate | Issue form | Issue | 20-issue-form-empty.png | yes |
| Issuing a certificate | Required field missing | Press Issue certificate on an empty form | 21-issue-missing-fields.png | yes |
| Issuing a certificate | Validity date in the past | Choose a past date | 22-issue-past-date.png | yes |
| Issuing a certificate | Fields rejected by the schema | The server refuses some values | 21b-issue-invalid-fields.png | yes (simulated) |
| Issuing a certificate | Number already used | Reuse a certificate number | 24-issue-duplicate-number.png | yes |
| Issuing a certificate | Offer ready | Submit a correct form | 23-issue-offer-ready.png | yes |
| Issuing a certificate | Several certificate types | The body may issue more than one | 129m-issue-two-types.png | yes (simulated) |
| Issuing a certificate | No certificate type allowed | The TAO gave no type | 130m-issue-no-type.png | yes (simulated) |
| Issuing a certificate | Loading | While the form loads | 131m-issue-loading.png | yes (simulated) |
| Issuing a certificate | Newly registered organisation | Sign in before the accreditation is published | 25-issue-not-yet-accredited.png | yes |
| Issuing a certificate | Accreditation in EBSI: pending | Issue → Accreditation in EBSI | 26-issue-ebsi-pending.png | yes |
| Issuing a certificate | Accreditation in EBSI: done | After the keys and accreditation are published | 27-issue-ebsi-accredited.png | yes |
| Issuing a certificate | Accreditation ending soon | 30 days or less remaining | 28-issue-accreditation-ending.png | yes |
| Issuing a certificate | Accreditation ended | After the end date | 29-issue-accreditation-ended.png | yes |
| Certificate lifecycle | Overview | Lifecycle | 31-lifecycle-list.png | yes |
| Certificate lifecycle | No certificates | Nothing issued yet | 31b-lifecycle-empty.png | yes (simulated) |
| Certificate lifecycle | Filter by status | Status → suspended → Search | 32-lifecycle-filter-suspended.png | yes |
| Certificate lifecycle | No match | Search for an unknown number | 33-lifecycle-no-match.png | yes |
| Certificate lifecycle | What another certification body sees | Sign in as a different TI | 30-lifecycle-new-organisation.png | yes |
| Certificate lifecycle | Propose a suspension | Suspend on a collected certificate | 34-lifecycle-suspend-form.png | yes |
| Certificate lifecycle | Reason "other" needs a note | Reason → other | 35-lifecycle-reason-other-note.png | yes |
| Certificate lifecycle | Proposed | Propose | 37-lifecycle-proposed.png | yes |
| Certificate lifecycle | Second person's view | Sign in as another status manager | 38-lifecycle-approver-view.png | yes |
| Certificate lifecycle | Jump to a request | Click a sign-in notice | 39-lifecycle-highlighted-request.png | yes |
| Certificate lifecycle | Rejected | Reject | 40-lifecycle-rejected.png | yes |
| Certificate lifecycle | Emergency suspension | Emergency suspend | 36-lifecycle-emergency-form.png | yes |
| Certificate lifecycle | Suspended at once | Suspend now | 41-lifecycle-emergency-done.png | yes |
| Certificate lifecycle | Suspended certificate | Lifecycle after suspension | 42-lifecycle-emergency-suspended.png | yes |
| Certificate lifecycle | Propose reinstatement | Reinstate | 43-lifecycle-reinstate-form.png | yes |
| Certificate lifecycle | Approved | Second person approves | 44-lifecycle-approved.png | yes |
| Certificate lifecycle | Valid again | After confirmation | 45-lifecycle-reinstated.png | yes |
| Certificate lifecycle | Revoked, expired and unreadable certificates | Such records exist | 128m-lifecycle-revoked-expired.png | yes (simulated) |
| Certificate lifecycle | New offer | New offer on an uncollected certificate | 46-lifecycle-new-offer.png | yes |
| Verification | Start | Verification | 47-verify-start.png | yes |
| Verification | Waiting for the holder | Request a presentation | 48-verify-waiting.png | yes |
| Verification | VALID | Holder presents a valid certificate | 49-verify-result-valid.png | yes |
| Verification | SUSPENDED | Holder presents a suspended certificate | 51-verify-result-suspended.png | yes |
| Verification | INVALID_SIGNATURE | The certificate was altered | 50-verify-result-invalid-signature.png | yes |
| Verification | REVOKED | Holder presents a revoked certificate | 121m-verify-result-revoked.png | yes (simulated) |
| Verification | EXPIRED | The validity date has passed | 122m-verify-result-expired.png | yes (simulated) |
| Verification | NOT_YET_VALID | The validity has not started | 123m-verify-result-not-yet-valid.png | yes (simulated) |
| Verification | UNTRUSTED_ISSUER | The issuer's accreditation chain is missing or invalid | 124m-verify-result-untrusted-issuer.png | yes (simulated) |
| Verification | STATUS_UNAVAILABLE | The registry record cannot be read | 125m-verify-result-status-unavailable.png | yes (simulated) |
| Verification | INDETERMINATE | The verification cannot be completed | 126m-verify-result-indeterminate.png | yes (simulated) |
| Verification | Shared data deleted | Look at an old result | 127m-verify-result-data-deleted.png | yes (simulated) |
| Verification | Holder declined | Holder refuses in the app | 52-verify-declined.png | yes |
| Verification | Request expired | Nobody answers in time | 53-verify-expired.png | yes (simulated) |
| Verification | No camera | Scan with the camera on a computer without one | 54-verify-phone-camera-error.png | yes |
| Verification | No QR code in the picture | Upload a photo without a code | 55-verify-phone-no-qr.png | yes |
| Verification | Not a wallet code | Paste other text, then Connect to the wallet | 56-verify-phone-invalid-code.png | yes |
| Verification | Waiting for the holder's confirmation | Connect to the wallet | 139-verify-phone-waiting.png | yes |
| Verification | Result from the phone | The holder confirms with their PIN | 140-verify-phone-result.png | yes |
| Verification | Declined on the phone | The holder taps Decline | 141-verify-phone-declined.png | yes |
| Verification | Phone address not allowed | The phone is outside the permitted networks | 142-verify-phone-address-refused.png | yes |
| Governance | Overview | Governance | 80-governance-overview.png | yes |
| Governance | No voting role | Sign in without signer A or B | 92-governance-no-role.png | yes |
| Governance | Newly registered organisation | Sign in as a new body without a voting role | 50-governance-not-set-up.png | yes |
| Governance | Connect a wallet | A browser wallet is installed | 136m-governance-wallet-connect.png | yes (simulated) |
| Governance | Wrong network | The wallet is on another chain | 137m-governance-wallet-wrong-network.png | yes (simulated) |
| Governance | Not a signer | The account has no signer key | 138m-governance-wallet-not-signer.png | yes (simulated) |
| Governance | Vote with an external wallet | External signer wallet | 81-governance-external-wallet.png | yes |
| Governance | Veto a proposal | Veto | 82-governance-veto-confirm.png | yes |
| Governance | Change a decision rule | Contract rules → Change | 83-governance-rule-change-a-decision-rule.png | yes |
| Governance | Replace a key | Change → Replace a key | 84-governance-rule-replace-a-key-rotation.png | yes |
| Governance | Add a key | Change → Add a key | 85-governance-rule-add-a-key.png | yes |
| Governance | Remove a key | Change → Remove a key | 86-governance-rule-remove-a-key.png | yes |
| Governance | Proposal lifetime | Change → how long proposals stay open | 87-governance-rule-change-how-long-proposals-stay-open.png | yes |
| Governance | Change ready to propose | Enter a new value | 88-governance-rule-ready.png | yes |
| Governance | Rule change proposed | Propose the change | 89-governance-rule-proposed.png | yes |
| Governance | Veto a rule change | Veto on the rule change | 90-governance-veto-rule-confirm.png | yes |
| Governance | Vetoed | Confirm | 91-governance-rule-vetoed.png | yes |
| Governance | Audit check | Proposal ID, issuer DID, licence identifier → Verify the record key | 92b-governance-audit-check.png | yes |
| Schemas | Certificate types | Schemas | 58-schemas.png | yes |
| Schemas | Attributes | Attributes | 59-schemas-attributes.png | yes |
| Accreditation | RootTAO view | supervisor → Accreditation | 74-accreditation-roottao.png | yes |
| Accreditation | TAO view | mirri → Accreditation | 60-accreditation-tao.png | yes |
| Accreditation | DID not registered | Enter an unknown DID | 61-accreditation-did-not-registered.png | yes |
| Accreditation | Invalid e-mail | Enter a bad address | 62-accreditation-bad-email.png | yes |
| Accreditation | Invitation created | Select and create an invitation | 63-accreditation-invitation.png | yes |
| Accreditation | Awaiting registration | Before the organisation registers | 64-accreditation-waiting-registration.png | yes |
| Accreditation | New invitation | New invitation | 65-accreditation-new-invitation.png | yes |
| Accreditation | Registered | After registration | 66-accreditation-registered.png | yes |
| Accreditation | Allowed certificate types | Schemas on the row | 67-accreditation-edit-schemas.png | yes |
| Accreditation | EBSI status | EBSI on the row | 68-accreditation-ebsi.png | yes |
| Accreditation | End date | Accreditation on the row | 69-accreditation-end-date.png | yes |
| Accreditation | End now: confirmation | End now | 70-accreditation-end-confirm.png | yes |
| Accreditation | Ending soon | Set a date within 30 days | 71-accreditation-ending-soon.png | yes |
| Accreditation | Ended | End accreditation | 72-accreditation-ended.png | yes |
| Accreditation | Revoke accreditation | Revoke on the row | 73-accreditation-revoke-form.png | yes |
| Accreditation | Ready to revoke | Fill in the form | 75-accreditation-revoke-ready.png | yes |
| Accreditation | Revoked | Revoke accreditation | 76-accreditation-revoked.png | yes |
| Accreditation | Revoked organisation: signed out | Its open session is reloaded | 121-revoked-organisation-session.png | yes |
| Accreditation | Revoked organisation: sign-in refused | It tries to sign in | 122-revoked-organisation-sign-in.png | yes |
| Audit | Audit log | Audit | 102-audit-full.png | yes |
| Audit | Top of the page | Audit | 93-audit-log.png | yes |
| Audit | Filter by certificate | Enter a certificate ID (`urn:uuid:…`) → Filter | 94-audit-log-filtered.png | yes |
| Audit | Filtering by a name finds nothing | Enter a user name | 94b-audit-filter-name-no-result.png | yes |
| Audit | Tampering detected | An entry was altered or deleted | 134m-audit-tampered.png | yes (simulated) |
| Audit | Anchored decisions | credential_id → Anchored decisions | 95-audit-anchored-decisions.png | yes |
| Audit | Disclose the licence identifier? | Get the licence identifier | 96-audit-disclose-confirm.png | yes |
| Audit | Record key | Disclose | 97-audit-record-key.png | yes |
| Audit | Proposal belongs to the certificate | Proposal number → Verify in the contract | 98-audit-key-verified.png | yes |
| Audit | Unknown proposal | A number that does not exist | 99-audit-key-unknown-proposal.png | yes |
| Audit | Disclose a reason? | Verify the reason | 100-audit-reason-confirm.png | yes |
| Audit | Reason confirmed | Disclose | 101-audit-reason-result.png | yes |
| Account administration | No permission | Open /admin/ without staff rights | 103-admin-no-permission.png | yes |
| Account administration | Administration home | Open /admin/ as supervisor | 104-admin-home.png | yes |
| Account administration | Accounts | Account administration | 105-admin-accounts.png | yes |
| Account administration | Search with no result | Search an unknown name | 106-admin-accounts-no-result.png | yes |
| Account administration | New account | New account | 107-admin-account-new.png | yes |
| Account administration | Passwords differ | Save | 108-admin-account-password-mismatch.png | yes |
| Account administration | Weak password | Save | 109-admin-account-weak-password.png | yes |
| Account administration | Account saved | Save | 110-admin-account-saved.png | yes |
| Account administration | Edit an account | Click a user name | 111b-admin-account-edit.png | yes |
| Account administration | Delete: confirmation | Delete account | 112-admin-account-delete-confirm.png | yes |
| Account administration | Deleted | Confirm deletion | 113-admin-account-deleted.png | yes |
| Account administration | Groups | Groups | 114-admin-groups.png | yes |
| Account administration | New group | New group | 115-admin-group-new.png | yes |
| Account administration | Group saved | Save group | 116-admin-group-saved.png | yes |
| Account administration | Delete a group | Delete group | 117-admin-group-delete-confirm.png | yes |
| Account administration | Change your password | /admin/password_change/ | 118-admin-change-password.png | yes |
| Account administration | Passwords differ | Change password | 119-admin-change-password-mismatch.png | yes |
| — | Camera scanning of a holder's QR code | Headless browser without a camera; the code was pasted instead. | — | no |
| — | A genuinely revoked certificate | The contract enforces a delay of at least 24 hours; shown simulated. | — | no |

## Behaviour worth a look (checked automatically)

1. **Confirmed.** The audit filter box hints "e.g. alice, bob… or case-2026-0001", but the server matches only certificate IDs.
2. **Fixed** (2026-11-29, screenshots retaken). The product name and SK button on `/admin/` were practically invisible.
3. **Confirmed.** Lifecycle shows **New offer** on another body's certificate; clicking it returns 403 "Another TI issued this certificate".
4. **Confirmed, needs a decision.** A newly invited body sees every certificate including holder references, and could propose suspending another body's certificate (the proposal was then rejected). `server/lifecycle/access.ts` says this is deliberate.
5. **Confirmed.** The sign-in screen has no password-recovery link; with e-mail off (`BACK_OFFICE_PASSWORD_RECOVERY_ENABLED=false`) the form answers "Not found".

## Test data this walkthrough added to the local installation

Organisation "Guide Training Institute (test)" and "Second Test Institute" (accounts `guide_ti`, `guide_ti2`, both revoked), test certificates (`TEST-001`, `GUIDE-004`, `GUIDE-005`, `GUIDE-WEB-1`, `GUIDE-WEB-2`), one vetoed rule change and audit entries. Remove with a fresh reset of the local stack.
