# Atest Wallet: screen inventory

Coverage matrix for the mobile user guide (`README.md` in this folder): every screen and state of the wallet, how to reach it, and the image that shows it. **Covered** is `yes` when `images/<file>` exists and the README describes it.

Screenshots: iPhone 17, English, light mode.

## Screens

Legend: **Prereq** is the state you need first. **How to reach it** is the path from a known state. Labels are English.

### A. First launch and wallet creation

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| A1 | Onboarding page 1 "Atest" | Launch the app | Fresh install (no wallet). If a wallet exists, reinstall the app (`xcrun simctl uninstall booted <bundle id>` then `launch`) or use ⋮ → "Delete account". | 01-onboarding-1.png | yes |
| A2 | Onboarding page 2 "Store or share data" | Swipe left on A1 | | 02-onboarding-2.png | yes |
| A3 | Onboarding page 3 "Keep track of what you share" | Swipe left | | 03-onboarding-3.png | yes |
| A4 | Onboarding page 4 "Verify a license" | Swipe left. Shows "Get started". | | 04-onboarding-4.png | yes |
| A5 | Language toggle SK/EN | Header toggle on onboarding. Capture once in Slovak to show the default language, then switch to EN. | | 05-onboarding-language | yes |
| A6 | Register (holder): empty form | "Get started" (or "Skip") | | 06-register.png | yes |
| A7 | Register: validation error snackbar | Enter `12` + `12`, tick the terms, tap "Get started" → "The PIN must have 4 characters". (Optional: mismatched PINs → "The PINs do not match".) | | 07-register-pin-error | yes |
| A8 | Terms of use modal (register variant, "I agree") | Tap the text "I agree to the terms of use" | | 08-terms.png | yes |
| A9 | Register: filled form | PIN `1234` twice, terms ticked | | 09-register-filled.png | yes |
| A10 | Recovery phrase (blurred) | "Get started" → shows "Creating the user...", then this screen | | 10-recovery-phrase-hidden.png | yes |
| A11 | Recovery phrase (revealed) | Tap "Tap to show the recovery phrase". **Write the 12 words down** (needed for A13 and B1). | | 11-recovery-phrase.png | yes |
| A12 | Confirm recovery phrase: wrong order error | "Continue" → tap 2 chips in the wrong order → "Confirm" → "Incorrect recovery phrase!". Then "Clear". | | 12-confirm-phrase-error.png | yes |
| A13 | Confirm recovery phrase: completed | Tap all words in the right order (before "Confirm") | | 13-confirm-phrase.png | yes |
| A14 | Derivation path (hidden/revealed) | "Confirm" → tap "Tap to show the derivation path" | | 14-derivation-path.png, 14b-derivation-path-shown | yes |
| A15 | Licenses tab: empty (first landing) | "Continue" | | 15-licenses-empty.png | yes |
| A16 | Warning "No wallet has been created yet. Create one first." | Optional. Leave registration before the derivation-path "Continue" (for example with `open_url` and an offer link), or tap "Sign in" with no wallet. | No wallet | 15b-no-wallet-warning | yes |

### B. Restore an existing wallet

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| B1 | Restore wallet form (word counter "N of 12 words") | Login → "Create a new wallet" → alert "Create new" → Register screen → "Restore from the security phrase". Type a few words so the counter shows. (Opening Register does not delete the wallet. Only finishing a new registration or a restore replaces it.) | Wallet from A exists | 16-restore.png | yes |
| B2 | Alert "Replace the wallet?" | Fill all 12 words + new PIN `1234` twice → "Restore wallet" | A wallet exists | 17-restore-replace-alert.png | yes |
| B3 | Restore result snackbar ("Licenses from the backup: N" / "No backup … found") | "Replace" | Backend up | 18-restore-done.png, 18b-restore-no-backup | yes |
| B4 | Restore error (unknown words / invalid phrase) | Enter 12 random words → "Restore wallet" | | 19-restore-error | yes |

> Do B **after** section D if you want the "Licenses from the backup: 1" variant. Otherwise do it right after A and take the "no backup" variant. Either is fine; say which in the README.

### C. Sign-in, lock and menu

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| C1 | Login "License holder login" | ⋮ → "Sign out", or send the app to the background (`button` HOME, then relaunch the app) | Wallet exists | 20-login.png | yes |
| C2 | Login: "Incorrect PIN" snackbar | Enter `9999` → "Unlock" | | 21-login-wrong-pin.png | yes |
| C3 | Alert "Create a new wallet?" | Login → "Create a new wallet". **Tap "Cancel"** to keep the wallet. | | 22-login-new-wallet-alert.png | yes |
| C4 | Header ⋮ menu (holder) | After unlocking, tap ⋮ top-right on any tab | | 23-menu.png | yes |
| C5 | Terms of use modal (menu variant, "Close") | ⋮ → "Terms of use" | | 24-terms-menu.png | yes |
| C6 | Delete account confirmation dialog | ⋮ → "Delete account". **Tap "Cancel"** (do this as the very last capture if you want to show the result). | | 25-delete-account.png | yes |

### D. Receiving a license (issuance, OpenID4VCI)

Web side: log in at `http://<host>:5173/` as `alice` → **Vydanie** (Issue) tab → choose the license type, fill the holder fields → issue. The page shows a QR code, the offer link and a **PIN for the holder**.

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| D1 | Web: sign-in page | Browser → `http://<host>:5173/` | | 26-web-login.png | yes |
| D2 | Web: Issue form | Sign in as alice → Vydanie | | 27-web-issue-form.png | yes |
| D3 | Web: offer QR + PIN | Submit the form | | 28-web-offer-qr.png | yes |
| D4 | QR scanner screen | Licenses → "Scan" (a permission prompt appears if camera access is not granted) | | 29-scanner.png, 29b-scanner-no-permission | yes |
| D5 | (Deep link) Login prompt after the link | `open_url` with the `openid-credential-offer://…` link from D3 | Wallet exists | 30-offer-login.png | yes |
| D6 | Offer PIN modal | Enter wallet PIN `1234` → "Unlock" | Offer has a PIN | 31-offer-pin.png | yes |
| D7 | Offer PIN error | Enter a wrong offer PIN → "Incorrect offer PIN…". Use only **one** wrong try; five lock the offer. | | 32-offer-pin-error.png | yes |
| D8 | "Request a license" modal | Enter the correct PIN from D3 → "Confirm" | | 33-request-license.png | yes |
| D9 | Success snackbar "The license has been issued" + list | "Request" | | 34-license-issued.png | yes |
| D10 | (Optional) Cancelled request snackbar | Repeat D2–D8 with a new offer and tap "Cancel" → "The license request was cancelled" | | 35-license-request-cancelled.png | yes |

### E. My licenses

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| E1 | Licenses list (collapsed card) | Licenses tab | ≥1 license (D) | 36-licenses-list.png | yes |
| E2 | License detail (expanded accordion) | Tap the card. Shows Number / Issued on / Valid until and "Long press any value to copy it in full". Scroll to capture the rest if needed (`-2` suffix). | | 37-license-detail.png, 37-license-detail-2 | yes |
| E3 | Generate PDF dialog | In the detail → "Generate PDF" | | 38-pdf-dialog.png | yes |
| E4 | OS share sheet with the PDF | "Confirm". Then close the sheet. | | 39-pdf-share.png | yes |
| E5 | Refresh snackbar | "Refresh licenses" → "The license list has been refreshed" | | 40-licenses-refreshed.png | yes |
| E6 | Suspended license (red, alert icon) | Web: alice → **Životný cyklus** (Lifecycle) → find the license → suspend. This is four-eyes: alice proposes, then log in as `bob` → approve. Then app → "Refresh licenses". | | 41-web-suspend-1-propose … -3-done.png, 42-license-suspended | yes |
| E7 | Revoked license | Same as E6, with revoke | | 43-web-revoke-*, 44-license-revoked | yes |

### F. Presenting a license to a verifier (OpenID4VP via the back office)

Web side: log in as `alice` (verifier role) → **Overenie** (Verify) tab → create a request. The page shows a QR code and an `openid4vp://` link.

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| F1 | Web: verification request QR | Overenie → new request | | 46-web-verify-request.png | yes |
| F2 | "Present licenses" modal: checking status | `open_url` with the `openid4vp://` link → PIN `1234` → modal shows "Checking the licenses' current status…" | Valid license | 47-present-intro | yes |
| F3 | Present modal: select license ("Selected: x of y") | Wait | | 48-present-select.png, 48b-present-selected | yes |
| F4 | Present modal: requested vs optional attributes | "Continue" | | 49-present-attributes | yes |
| F5 | Success "The presentation succeeded" → Presentations tab | "Share" | | 50-present-success.png | yes |
| F6 | Web: verification result | Back in the browser: the result appears on the request page | | 51-web-verify-result.png | yes |
| F7 | Decline from the modal | New request (F1) → `open_url` → Cancel/close → web shows "declined" | | 52-present-declined.png, 53-web-declined | yes |
| F8 | Present modal "None of your licenses can be presented now" / "You have no license stored…" | Open a request link when the only license is revoked, or before section D | Optional | 54-present-none.png, 54b-present-no-license | yes |

### G. Presentations tab and history

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| G1 | Presentations: empty | Presentations tab before F (do this right after A15) | | 55-presentations-empty.png | yes |
| G2 | Presentations: list "Active presentations / Records: N" | Presentations tab after F | | 56-presentations-list.png | yes |
| G3 | Presentation details | Tap a row | | 57-presentation-detail.png | yes |
| G4 | Manage mode (select, "Revoke") | "Manage" → select one | | 58-presentations-manage.png | yes |
| G5 | Access revoked snackbar | "Revoke" → "Access is revoked. The verification service no longer has the data you presented." | | 59-presentation-revoked.png | yes |
| G6 | History: empty | History tab right after A15 | | 60-history-empty.png | yes |
| G7 | History: list (License added, Presentation made, …) | History tab after D/F | | 61-history-list.png | yes |

### H. Verifying someone else's license on the phone

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| H1a | Verify tab: choose how to verify | Verify tab | | 62-verify-qr.png | yes |
| H1b | Verify: request QR code | Verify → "Show a request QR code" | Backend up | 62b-verify-request-qr.png | yes |
| H1c | Verify: verification service unavailable | Verify → "Show a request QR code" while the service is stopped | Backend down | 62c-verify-service-unavailable.png | yes |
| H2 | Verify: expired request | Wait until the request expires (the "valid until" time) | | 63-verify-expired.png | yes |
| H3 | Verify: result (Valid) + "Show verification details" | Show a request QR code → the holder scans it with another wallet | Second phone | 64-verify-result.png, 64b-verify-result-footer.png, 64c-verify-details.png | yes (earlier capture) |
| H4 | Guest verify (no wallet) | Login → "Verify a license without signing in" → the Verify screen without a wallet | | 65-verify-guest.png | yes |
| H5 | Verify offline: scan holder's QR | Verify → "Scan the holder's QR code" → scanner | Second phone with a camera | 29-scanner.png | yes |

### I. Present phone-to-phone (no server)

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| I1 | Present: "Opening the exchange…" → QR "Waiting for the verifier…" | Licenses → "Present to a verifier" | License; Wi-Fi | 67-present-p2p-qr | yes |
| I3 | Request view / sending / done (shared, declined, timed out) | The verifier scans the code from I1 and sends a request | Verifier (second phone or web console) | 68, 68b, 69b, 69c, 69-present-p2p-timeout | yes |

### J. Identities (DIDs)

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| J1 | My identities: empty or list | ⋮ → "Manage DIDs" | | 70-dids | yes |

### K. Organisation profile (issuer/verifier on the phone)

| # | Screen / state | How to reach it | Prereq | Image | Covered |
| --- | --- | --- | --- | --- | --- |
| K1 | Organisation: Sign in tab | ⋮ → "Switch to organisation" (or Register → "For organisations") | | 72-org-signin.png | yes |
| K2 | Organisation: Register tab (invitation) | Tap the "Register" tab. Fields: Username, Password, "Invitation from the TAO". Don't submit. | | 73-org-register.png | yes |
| K3 | Org sign-in error (wrong credentials) | Username `alice`, wrong password → "Sign in" | | 74-org-signin-error.png | yes |
| K4 | Organisation PIN step ("accredited until …") | Correct alice credentials → "Sign in" → PIN `1234` twice | | 75-org-pin.png | yes |
| K5 | Org tabs: Issue → org password sign-in | "Create profile" → Issue tab | | 76-org-issue-signin.png | yes |
| K6 | Issue form (kind of license, holder reference, fields, date picker) | Enter alice's password → "Sign in". Open a date field to capture the picker (`-2`). | | 77-org-issue-form.png, 77-org-issue-form-2 | yes |
| K7 | Offer ready (QR + "PIN for the holder" + "Share the link") | Fill → "Issue the license" | | 78-org-offer.png | yes |
| K8 | Org ⋮ menu (violet accent, "Switch to license holder") | ⋮ | | 79-org-menu.png, 79b-org-delete-dialog | yes |
| K9 | Login: organisation | ⋮ → "Sign out" while in the org profile | | 80-org-login.png | yes |
| K10 | Org Verify tab / History tab | Verify / History tabs in the org profile | | 81-org-verify.png, 82-org-history | yes |
| K11 | Login: accreditation revoked + "Remove the organisation profile?" | Needs the org's accreditation revoked on the web. Destructive for the seed data. **Skip**: describe only. | | 84-org-revoked-login.png, 85-org-revoked-remove-alert | yes (on a test organisation) |
| K12 | Warning "Only the license holder's wallet takes and presents licenses…" | `open_url` an offer link while the org profile is active and no holder wallet exists. Optional. | | 83-org-deeplink-warning.png | yes |

