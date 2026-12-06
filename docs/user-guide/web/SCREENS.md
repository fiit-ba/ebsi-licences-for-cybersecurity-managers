# Web console: screen inventory

Coverage matrix for the web user guide (`README.md` in this folder): every screen and state of the console, how to reach it, and the image that shows it. **Covered** is `yes` when `images/<file>` exists and the README describes it.

Screenshots: 1280×860, English.

## Screens

Legend: **Prereq** is the state you need first. **How to reach it** is the path from a known state. Labels are English.

### A. Signing in

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| A1 | Slovak is the default language | Open the console | | 00-sign-in-slovak.png | yes |
| A2 | Sign in | Open the console, choose EN | | 01-sign-in.png | yes |
| A3 | Empty fields | Press Sign in with nothing filled in | | 02-sign-in-empty.png | yes |
| A4 | Wrong user name or password | Enter a wrong password | | 03-sign-in-wrong.png | yes |
| A5 | Requests waiting for you | Sign in while status changes are open | | 09-sign-in-notices.png | yes |
| A6 | Session expired | Stay inactive for 15 minutes | | 10-session-expired.png | yes |
| A7 | Too many attempts | Repeated sign-in tries | | 135m-sign-in-too-many.png | yes |
| A8 | Loading your profile | Right after signing in | | 132m-profile-loading.png | yes |
| A9 | A page failed to display | An unexpected error | | 133m-page-error.png | yes |
| A10 | Console in Slovak | Use SK / EN at the bottom of the side menu | | 12-console-slovak.png | yes |
| A11 | Blockchain unavailable | The ledger cannot be reached | | 11-blockchain-unavailable.png | yes |
| A12 | Governance alerts | Sign in while the ledger has news for your organisation | | 150-governance-alerts.png | yes |

### B. Registering an organisation

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| B1 | Registration form | Sign-in screen → Registration | | 04-registration.png | yes |
| B2 | Passwords differ | Type two different passwords | | 05-registration-mismatch.png | yes |
| B3 | Password too weak | Valid invitation, weak password | | 06-registration-weak-password.png | yes |
| B4 | Invitation not valid | Wrong, used or expired code | | 07-registration-bad-invitation.png | yes |
| B5 | Registered | Valid invitation and strong password | | 08-registration-success.png | yes |

### C. Password recovery

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| C1 | Ask for a link | Open /password_reset/ | | 13-password-reset-request.png | yes |
| C2 | Recovery switched off | Send the form on an installation without e-mail | | 14-password-reset-unavailable.png | yes |
| C3 | Link sent | Send the form | | 15-password-reset-sent.png | yes |
| C4 | Link invalid or expired | Open a bad link | | 16-password-reset-link-invalid.png | yes |
| C5 | Choose a new password | Open the link from the e-mail | | 17-password-reset-new.png | yes |
| C6 | Passwords differ | Type two different passwords | | 18-password-reset-mismatch.png | yes |
| C7 | Password changed | Submit matching passwords | | 19-password-reset-complete.png | yes |

### D. Roles and the side menu

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| D1 | An account with no role | Sign in with an account in no group | | 111-console-no-role.png | yes |

### E. Issuing a certificate

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| E1 | Issue form | Issue | | 20-issue-form-empty.png | yes |
| E2 | Required field missing | Press Issue certificate on an empty form | | 21-issue-missing-fields.png | yes |
| E3 | Validity date in the past | Choose a past date | | 22-issue-past-date.png | yes |
| E4 | Fields rejected by the schema | The server refuses some values | | 21b-issue-invalid-fields.png | yes |
| E5 | Number already used | Reuse a certificate number | | 24-issue-duplicate-number.png | yes |
| E6 | Offer ready | Submit a correct form | | 23-issue-offer-ready.png | yes |
| E7 | Several certificate types | The body may issue more than one | | 129m-issue-two-types.png | yes |
| E8 | No certificate type allowed | The TAO gave no type | | 130m-issue-no-type.png | yes |
| E9 | Loading | While the form loads | | 131m-issue-loading.png | yes |
| E10 | Newly registered organisation | Sign in before the accreditation is published | | 25-issue-not-yet-accredited.png | yes |
| E11 | Accreditation in EBSI: pending | Issue → Accreditation in EBSI | | 26-issue-ebsi-pending.png | yes |
| E12 | Accreditation in EBSI: done | After the keys and accreditation are published | | 27-issue-ebsi-accredited.png | yes |
| E13 | Accreditation ending soon | 30 days or less remaining | | 28-issue-accreditation-ending.png | yes |
| E14 | Accreditation ended | After the end date | | 29-issue-accreditation-ended.png | yes |

### F. Certificate lifecycle

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| F1 | Overview | Lifecycle | | 31-lifecycle-list.png | yes |
| F2 | No certificates | Nothing issued yet | | 31b-lifecycle-empty.png | yes |
| F3 | Filter by status | Status → suspended → Search | | 32-lifecycle-filter-suspended.png | yes |
| F4 | No match | Search for an unknown number | | 33-lifecycle-no-match.png | yes |
| F5 | What another certification body sees | Sign in as a different TI | | 30-lifecycle-new-organisation.png | yes |
| F6 | Propose a suspension | Suspend on a collected certificate | | 34-lifecycle-suspend-form.png | yes |
| F7 | Reason "other" needs a note | Reason → other | | 35-lifecycle-reason-other-note.png | yes |
| F8 | Proposed | Propose | | 37-lifecycle-proposed.png | yes |
| F9 | Second person's view | Sign in as another status manager | | 38-lifecycle-approver-view.png | yes |
| F10 | Jump to a request | Click a sign-in notice | | 39-lifecycle-highlighted-request.png | yes |
| F11 | Rejected | Reject | | 40-lifecycle-rejected.png | yes |
| F12 | Emergency suspension | Emergency suspend | | 36-lifecycle-emergency-form.png | yes |
| F13 | Suspended at once | Suspend now | | 41-lifecycle-emergency-done.png | yes |
| F14 | Suspended certificate | Lifecycle after suspension | | 42-lifecycle-emergency-suspended.png | yes |
| F15 | Propose reinstatement | Reinstate | | 43-lifecycle-reinstate-form.png | yes |
| F16 | Approved | Second person approves | | 44-lifecycle-approved.png | yes |
| F17 | Valid again | After confirmation | | 45-lifecycle-reinstated.png | yes |
| F18 | Revoked, expired and unreadable certificates | Such records exist | | 128m-lifecycle-revoked-expired.png | yes |
| F19 | New offer | New offer on an uncollected certificate | | 46-lifecycle-new-offer.png | yes |
| F20 | Supervisory authority: ask the TI | RootTAO account → Lifecycle → Ask the TI to suspend / revoke | | 151-lifecycle-ask-ti-form.png | yes |
| F21 | Request sent | Ask the TI | | 152-lifecycle-ask-ti-sent.png | yes |
| F22 | TI declines a request | TI status manager → Supervisory authority requests → Decline… | | 153-lifecycle-ti-decline.png | yes |
| F23 | Case opened | TI status manager → Open a case | | 154-lifecycle-case-opened.png | yes |
| F24 | Case approved | Second status manager → Approve | | 155-lifecycle-case-approved.png | yes |

### G. Verification

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| G1 | Start | Verification | | 47-verify-start.png | yes |
| G2 | Waiting for the holder | Request a presentation | | 48-verify-waiting.png | yes |
| G3 | VALID | Holder presents a valid certificate | | 49-verify-result-valid.png | yes |
| G4 | SUSPENDED | Holder presents a suspended certificate | | 51-verify-result-suspended.png | yes |
| G5 | INVALID_SIGNATURE | The certificate was altered | | 50-verify-result-invalid-signature.png | yes |
| G6 | REVOKED | Holder presents a revoked certificate | | 121m-verify-result-revoked.png | yes |
| G7 | EXPIRED | The validity date has passed | | 122m-verify-result-expired.png | yes |
| G8 | NOT_YET_VALID | The validity has not started | | 123m-verify-result-not-yet-valid.png | yes |
| G9 | UNTRUSTED_ISSUER | The issuer's accreditation chain is missing or invalid | | 124m-verify-result-untrusted-issuer.png | yes |
| G10 | STATUS_UNAVAILABLE | The registry record cannot be read | | 125m-verify-result-status-unavailable.png | yes |
| G11 | INDETERMINATE | The verification cannot be completed | | 126m-verify-result-indeterminate.png | yes |
| G12 | Shared data deleted | Look at an old result | | 127m-verify-result-data-deleted.png | yes |
| G13 | Holder declined | Holder refuses in the app | | 52-verify-declined.png | yes |
| G14 | Request expired | Nobody answers in time | | 53-verify-expired.png | yes |
| G15 | No camera | Scan with the camera on a computer without one | | 54-verify-phone-camera-error.png | yes |
| G16 | No QR code in the picture | Upload a photo without a code | | 55-verify-phone-no-qr.png | yes |
| G17 | Not a wallet code | Paste other text, then Connect to the wallet | | 56-verify-phone-invalid-code.png | yes |
| G18 | Waiting for the holder's confirmation | Connect to the wallet | | 139-verify-phone-waiting.png | yes |
| G19 | Result from the phone | The holder confirms with their PIN | | 140-verify-phone-result.png | yes |
| G20 | Declined on the phone | The holder taps Decline | | 141-verify-phone-declined.png | yes |
| G21 | Phone address not allowed | The phone is outside the permitted networks | | 142-verify-phone-address-refused.png | yes |
| G22 | Holder withdrew the data | The holder revokes access in the wallet after presenting | | 160-verify-holder-withdrew.png | yes |

### H. Governance

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| H1 | Overview | Governance | | 80-governance-overview.png | yes |
| H2 | No voting role | Sign in without signer A or B | | 92-governance-no-role.png | yes |
| H3 | Newly registered organisation | Sign in as a new body without a voting role | | 50-governance-not-set-up.png | yes |
| H4 | Connect a wallet | A browser wallet is installed | | 136m-governance-wallet-connect.png | yes |
| H5 | Wrong network | The wallet is on another chain | | 137m-governance-wallet-wrong-network.png | yes |
| H6 | Not a signer | The account has no signer key | | 138m-governance-wallet-not-signer.png | yes |
| H7 | Vote with an external wallet | External signer wallet | | 81-governance-external-wallet.png | yes |
| H8 | Veto a proposal | Veto | | 82-governance-veto-confirm.png | yes |
| H9 | Change a decision rule | Contract rules → Change | | 83-governance-rule-change-a-decision-rule.png | yes |
| H10 | Replace a key | Change → Replace a key | | 84-governance-rule-replace-a-key-rotation.png | yes |
| H11 | Add a key | Change → Add a key | | 85-governance-rule-add-a-key.png | yes |
| H12 | Remove a key | Change → Remove a key | | 86-governance-rule-remove-a-key.png | yes |
| H13 | Proposal lifetime | Change → how long proposals stay open | | 87-governance-rule-change-how-long-proposals-stay-open.png | yes |
| H14 | Change ready to propose | Enter a new value | | 88-governance-rule-ready.png | yes |
| H15 | Rule change proposed | Propose the change | | 89-governance-rule-proposed.png | yes |
| H16 | Veto a rule change | Veto on the rule change | | 90-governance-veto-rule-confirm.png | yes |
| H17 | Vetoed | Confirm | | 91-governance-rule-vetoed.png | yes |
| H18 | Audit check | Proposal ID, issuer DID, licence identifier → Verify the record key | | 92b-governance-audit-check.png | yes |
| H19 | Check a new key | Connect a wallet → Check a new key before adding it to a DID document | | 156-governance-check-new-key.png | yes |

### I. Schemas

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| I1 | Certificate types | Schemas | | 58-schemas.png | yes |
| I2 | Attributes | Attributes | | 59-schemas-attributes.png | yes |

### J. Accreditation

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| J1 | RootTAO view | supervisor → Accreditation | | 74-accreditation-roottao.png | yes |
| J2 | TAO view | mirri → Accreditation | | 60-accreditation-tao.png | yes |
| J3 | DID not registered | Enter an unknown DID | | 61-accreditation-did-not-registered.png | yes |
| J4 | Invalid e-mail | Enter a bad address | | 62-accreditation-bad-email.png | yes |
| J5 | Invitation created | Select and create an invitation | | 63-accreditation-invitation.png | yes |
| J6 | Awaiting registration | Before the organisation registers | | 64-accreditation-waiting-registration.png | yes |
| J7 | New invitation | New invitation | | 65-accreditation-new-invitation.png | yes |
| J8 | Registered | After registration | | 66-accreditation-registered.png | yes |
| J9 | Allowed certificate types | Schemas on the row | | 67-accreditation-edit-schemas.png | yes |
| J10 | EBSI status | EBSI on the row | | 68-accreditation-ebsi.png | yes |
| J11 | End date | Accreditation on the row | | 69-accreditation-end-date.png | yes |
| J12 | End now: confirmation | End now | | 70-accreditation-end-confirm.png | yes |
| J13 | Ending soon | Set a date within 30 days | | 71-accreditation-ending-soon.png | yes |
| J14 | Ended | End accreditation | | 72-accreditation-ended.png | yes |
| J15 | Revoke accreditation | Revoke on the row | | 73-accreditation-revoke-form.png | yes |
| J16 | Ready to revoke | Fill in the form | | 75-accreditation-revoke-ready.png | yes |
| J17 | Revoked | Revoke accreditation | | 76-accreditation-revoked.png | yes |
| J18 | Revoked organisation: signed out | Its open session is reloaded | | 121-revoked-organisation-session.png | yes |
| J19 | Revoked organisation: sign-in refused | It tries to sign in | | 122-revoked-organisation-sign-in.png | yes |
| J20 | Cosigners | TAO → Accreditation → Cosigners on a TI row | | 157-accreditation-cosigners.png | yes |
| J21 | Change the TI's cosigners | Add a cosigner → Change cosigners | | 158-accreditation-cosigners-confirm.png | yes |
| J22 | Cosigners refused | Change cosigners with a list the contract rejects | | 159-accreditation-cosigners-refused.png | yes |

### K. Audit

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| K1 | Audit log | Audit | | 102-audit-full.png | yes |
| K2 | Top of the page | Audit | | 93-audit-log.png | yes |
| K3 | Filter by certificate | Enter a certificate ID (`urn:uuid:…`) → Filter | | 94-audit-log-filtered.png | yes |
| K4 | Filtering by a name finds nothing | Enter a user name | | 94b-audit-filter-name-no-result.png | yes |
| K5 | Tampering detected | An entry was altered or deleted | | 134m-audit-tampered.png | yes |
| K6 | Anchored decisions | credential_id → Anchored decisions | | 95-audit-anchored-decisions.png | yes |
| K7 | Disclose the licence identifier? | Get the licence identifier | | 96-audit-disclose-confirm.png | yes |
| K8 | Record key | Disclose | | 97-audit-record-key.png | yes |
| K9 | Proposal belongs to the certificate | Proposal number → Verify in the contract | | 98-audit-key-verified.png | yes |
| K10 | Unknown proposal | A number that does not exist | | 99-audit-key-unknown-proposal.png | yes |
| K11 | Disclose a reason? | Verify the reason | | 100-audit-reason-confirm.png | yes |
| K12 | Reason confirmed | Disclose | | 101-audit-reason-result.png | yes |

### L. Account administration

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| L1 | No permission | Open /admin/ without staff rights | | 103-admin-no-permission.png | yes |
| L2 | Administration home | Open /admin/ as supervisor | | 104-admin-home.png | yes |
| L3 | Accounts | Account administration | | 105-admin-accounts.png | yes |
| L4 | Search with no result | Search an unknown name | | 106-admin-accounts-no-result.png | yes |
| L5 | New account | New account | | 107-admin-account-new.png | yes |
| L6 | Passwords differ | Save | | 108-admin-account-password-mismatch.png | yes |
| L7 | Weak password | Save | | 109-admin-account-weak-password.png | yes |
| L8 | Account saved | Save | | 110-admin-account-saved.png | yes |
| L9 | Edit an account | Click a user name | | 111b-admin-account-edit.png | yes |
| L10 | Delete: confirmation | Delete account | | 112-admin-account-delete-confirm.png | yes |
| L11 | Deleted | Confirm deletion | | 113-admin-account-deleted.png | yes |
| L12 | Groups | Groups | | 114-admin-groups.png | yes |
| L13 | New group | New group | | 115-admin-group-new.png | yes |
| L14 | Group saved | Save group | | 116-admin-group-saved.png | yes |
| L15 | Delete a group | Delete group | | 117-admin-group-delete-confirm.png | yes |
| L16 | Change your password | /admin/password_change/ | | 118-admin-change-password.png | yes |
| L17 | Passwords differ | Change password | | 119-admin-change-password-mismatch.png | yes |
