# Atest Wallet: screen inventory and capture checklist

This is the working checklist for the mobile user guide (`README.md` in this folder).
It is built from `holder-wallet/src`: navigation lives in `src/app/navigation/`, and each screen
lives in `src/features/<feature>/screens/`. Every row gives the exact way to reach the screen
and the file the screenshot goes to, in guide order. Mark **Covered** as `yes` once
`images/<file>` exists and the README describes it.

## Before you start

| Item | Value |
| --- | --- |
| Device | iOS Simulator **iPhone 17** (UDID `73744064-84BF-4306-943A-C99BD765FD52`, iOS 27). Light mode. Coordinates are 402×874 points. |
| App build | `/Users/de1ik/Library/Application Support/Claude/simulator-builds/7abe7dea301e6809/DerivedData/Build/Products/Debug-iphonesimulator/atestwallet.app` (Debug, loads JS from Metro on port 8081) |
| Backend host | The LAN IP that `./start-mvp.sh` prints (currently `147.175.163.30`). Web console: `http://<host>:5173/`. API: `:8000`. EBSI mock: `:8090`. The app reads these from `holder-wallet/.env`. |
| Web accounts | Seeded by bootstrap (see `docs/GUIDE.md`, "Account" table). `alice` is the TI issuer, status manager and verifier. `bob` is the second status manager and verifier (needed for four-eyes approval). `supervisor` is the RootTAO/admin. `mirri` is a TAO. Password for all of them: the development default `PLR_DEV_PASSWORD` in the root `README.md`. Do not paste it into the guide. |
| Wallet PIN | Any 4+ digits you choose during registration. Use `1234` throughout so the steps are repeatable. |
| Language | The app starts in **Slovak**. Capture in English: switch with the SK/EN toggle in the onboarding header (or the ⋮ menu → "Switch to English"). Quote button labels in the README in English and add the Slovak label in parentheses for key buttons. |
| Screenshots | `mcp__Claude_Code_iOS_Simulator__control` `screenshot`, saved as `images/NN-name.png`. Web shots come from the built-in browser and use the `NN-web-…` prefix. |
| Taking screenshots | Every `screenshot` result is shown to the model but not written to disk. To save one as a file, run `xcrun simctl io 73744064-84BF-4306-943A-C99BD765FD52 screenshot docs/user-guide/mobile/images/NN-name.png`. For web shots, use `computer` `screenshot` to look, then save the page with a headless capture, or skip the web image and describe it if you can't save it. |

### Capture result (2026-11-28, second pass)

**81 inventory rows: 77 covered, 1 partial, 3 not captured.** 101 images, all used in `README.md`.

- Needs a physical device or cannot be provoked here: live camera scanning, the offline verifier screens on the phone, Wi-Fi errors, brief loading/"checking status" states, "Something went wrong", "Add a DID".
- Simulated: `44-license-revoked` (a temporary proxy reported "revoked"; the wallet's `.env` was restored afterwards). The phone's test license `GUIDE-004` stays "Revoked" until the wallet is reset.
- Phone-to-phone screens used the web console as verifier, with the Mac addressed as `192.168.65.254` (no setting changed).

#### App behaviour worth a look (checked)

1. **Confirmed in the app and code:** a wrong offer PIN closes the dialog with a technical message; `ERROR_PREAUTHORIZATION_PIN` is never reached because the token request throws first.
2. **Confirmed in code:** `NSCameraUsageDescription` exists only in Slovak; there are no localised strings.
3. **Confirmed in code and app:** the camera-denied screen has no back control or Settings link.
4. **Confirmed in code:** `SecurityPhrase` is only reachable from registration, contrary to its text.
5. **Seen in the debug build only:** a wrong wallet PIN logs "Error decrypting data: Cipher.final".
6. **Confirmed in code:** the "Request a license" organisation is the raw `credential_issuer` URL.

#### Issue form values (all required fields of the seeded schema)

Certificate title (prefilled) · Full name with titles (e.g. `Ing. Janko Mrkvička`) · Job position (optional, prefilled) · Training name (prefilled) · Training start/end date · Number of training days (`10`) · Number of teaching hours (`80`) · Knowledge standard (prefilled) · Certificate number (**unique per TI**: use `GUIDE-001`, `GUIDE-002`, … since `SMOKE-001` is taken) · Place of issue (`Bratislava`) · Date of issue · Issuing certification body (`STU FIIT`) · Signed by (`prof. Ing. Ján Novák, PhD., dean`) · Funding (optional). Also "Internal holder reference" (any text).

#### Simulator driving tips (learned during the smoke test)

- **Screenshots lag behind input.** After a tap that opens a modal, wait for or re-take the screenshot before the next tap. Several quick taps in a row get lost during animations.
- **Registration is saved only after the derivation-path "Continue".** If you leave the flow earlier (for example by opening a deep link), the wallet is not created and Login shows "No wallet has been created yet. Create one first." That warning state is worth a screenshot for the guide.
- **Confirming the recovery phrase:** the text field is read-only. Tap the word chips in order. After each tap the chips re-flow (they keep their order and are centred), so take a screenshot before each tap. Write the 12 words down from A11.
- **Unlock button:** the first tap while the keyboard is open only hides the keyboard. Tap "Unlock" or "Confirm" again.
- **Debug toast:** a dark "Open debugger to view warnings." LogBox toast can cover bottom buttons (Debug build). Close it with its ✕ (≈ x 370, y 811) before screenshots.
- **Deep link prompt:** the first `open_url` shows the iOS "Open in 'Atest'?" prompt. Tap "Open" (≈ x 275, y 474).
- **Point coordinates measured on iPhone 17:**
  - Register: PIN fields y 250 and 311; terms checkbox x 43 y 377; "Get started" y 505.
  - Terms modal: "I agree" y 803.
  - Recovery phrase card: y 365. Its "Continue": y 740. Derivation "Continue": y 690.
  - Login: PIN field y 418; "Unlock" y 492.
  - Offer PIN field: y 260. Its "Confirm" with the keyboard open: y 494.
  - "Request": y 803.

### QR codes and deep links (simulator only)

The simulator camera cannot scan. Wherever a real user would scan a QR code, do this instead:

1. In the web console, copy the link under or behind the QR. For the offer, use "copy link" or read the `href` with `read_page` / `find`. For a verification request, the link starts with `openid4vp://` (or `openid://`). For an offer, it starts with `openid-credential-offer://`.
2. Open it in the app with `control` `open_url` and the link as `url`. The app registers the `openid-credential-offer`, `openid4vp`, `openid` and `atest-backend-staging` schemes. The link first goes to the PIN login screen. After you unlock, the offer or presentation flow opens.
3. In the README, say: *"On a phone, scan the QR code with **Scan** instead."*

## Screens

Legend: **Prereq** is the state you need first. **Path** is the taps from a known state. Labels are English, with Slovak in parentheses where it helps.

### A. First launch and wallet creation

| # | Screen / state | Path | Prereq | File | Covered |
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

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| B1 | Restore wallet form (word counter "N of 12 words") | Login → "Create a new wallet" → alert "Create new" → Register screen → "Restore from the security phrase". Type a few words so the counter shows. (Opening Register does not delete the wallet. Only finishing a new registration or a restore replaces it.) | Wallet from A exists | 16-restore.png | yes |
| B2 | Alert "Replace the wallet?" | Fill all 12 words + new PIN `1234` twice → "Restore wallet" | A wallet exists | 17-restore-replace-alert.png | yes |
| B3 | Restore result snackbar ("Licenses from the backup: N" / "No backup … found") | "Replace" | Backend up | 18-restore-done.png, 18b-restore-no-backup | yes |
| B4 | Restore error (unknown words / invalid phrase) | Enter 12 random words → "Restore wallet" | | 19-restore-error | yes |

> Do B **after** section D if you want the "Licenses from the backup: 1" variant. Otherwise do it right after A and take the "no backup" variant. Either is fine; say which in the README.

### C. Sign-in, lock and menu

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| C1 | Login "License holder login" | ⋮ → "Sign out", or send the app to the background (`button` HOME, then relaunch the app) | Wallet exists | 20-login.png | yes |
| C2 | Login: "Incorrect PIN" snackbar | Enter `9999` → "Unlock" | | 21-login-wrong-pin.png | yes |
| C3 | Alert "Create a new wallet?" | Login → "Create a new wallet". **Tap "Cancel"** to keep the wallet. | | 22-login-new-wallet-alert.png | yes |
| C4 | Header ⋮ menu (holder) | After unlocking, tap ⋮ top-right on any tab | | 23-menu.png | yes |
| C5 | Terms of use modal (menu variant, "Close") | ⋮ → "Terms of use" | | 24-terms-menu.png | yes |
| C6 | Delete account confirmation dialog | ⋮ → "Delete account". **Tap "Cancel"** (do this as the very last capture if you want to show the result). | | 25-delete-account.png | yes |

### D. Receiving a license (issuance, OpenID4VCI)

Web side: log in at `http://<host>:5173/` as `alice` → **Vydanie** (Issue) tab → choose the license type, fill the holder fields → issue. The page shows a QR code, the offer link and a **PIN for the holder**.

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| D1 | Web: sign-in page | Browser → `http://<host>:5173/` | | 26-web-login.png | yes |
| D2 | Web: Issue form | Sign in as alice → Vydanie | | 27-web-issue-form.png | yes |
| D3 | Web: offer QR + PIN | Submit the form | | 28-web-offer-qr.png | yes |
| D4 | QR scanner screen | App: Licenses → "Scan". The simulator shows the camera-permission prompt or a black preview. Capture whatever appears (permission dialog = state "The app needs permission to use the camera"). Then go back. | | 29-scanner.png, 29b-scanner-no-permission | yes |
| D5 | (Deep link) Login prompt after the link | `open_url` with the `openid-credential-offer://…` link from D3 | Wallet exists | 30-offer-login.png | yes |
| D6 | Offer PIN modal | Enter wallet PIN `1234` → "Unlock" | Offer has a PIN | 31-offer-pin.png | yes |
| D7 | Offer PIN error | Enter a wrong offer PIN → "Incorrect offer PIN…". Use only **one** wrong try; five lock the offer. | | 32-offer-pin-error.png | yes |
| D8 | "Request a license" modal | Enter the correct PIN from D3 → "Confirm" | | 33-request-license.png | yes |
| D9 | Success snackbar "The license has been issued" + list | "Request" | | 34-license-issued.png | yes |
| D10 | (Optional) Cancelled request snackbar | Repeat D2–D8 with a new offer and tap "Cancel" → "The license request was cancelled" | | 35-license-request-cancelled.png | yes |

### E. My licenses

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| E1 | Licenses list (collapsed card) | Licenses tab | ≥1 license (D) | 36-licenses-list.png | yes |
| E2 | License detail (expanded accordion) | Tap the card. Shows Number / Issued on / Valid until and "Long press any value to copy it in full". Scroll to capture the rest if needed (`-2` suffix). | | 37-license-detail.png, 37-license-detail-2 | yes |
| E3 | Generate PDF dialog | In the detail → "Generate PDF" | | 38-pdf-dialog.png | yes |
| E4 | OS share sheet with the PDF | "Confirm". Then close the sheet. | | 39-pdf-share.png | yes |
| E5 | Refresh snackbar | "Refresh licenses" → "The license list has been refreshed" | | 40-licenses-refreshed.png | yes |
| E6 | Suspended license (red, alert icon) | Web: alice → **Životný cyklus** (Lifecycle) → find the license → suspend. This is four-eyes: alice proposes, then log in as `bob` → approve. Then app → "Refresh licenses". | | 41-web-suspend-1-propose … -3-done.png, 42-license-suspended | yes |
| E7 | Revoked license | Same as E6 with revoke (do it last; it cannot be undone). Issue a second license first if you still need a valid one for F/G. | | 43-web-revoke-*, 44-license-revoked | yes (phone state simulated) |
| E8 | Loading / error state "Something went wrong…" + "Reload" | Transient. Capture only if seen (for example, with the backend stopped). Otherwise mark it "described only". | | 45-licenses-error.png | no: transient / needs a provoked failure |

### F. Presenting a license to a verifier (OpenID4VP via the back office)

Web side: log in as `alice` (verifier role) → **Overenie** (Verify) tab → create a request. The page shows a QR code and an `openid4vp://` link.

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| F1 | Web: verification request QR | Overenie → new request | | 46-web-verify-request.png | yes |
| F2 | "Present licenses" modal: checking status | `open_url` with the `openid4vp://` link → PIN `1234` → modal shows "Checking the licenses' current status…" (transient) | Valid license | 47-present-intro | partial: intro shown; "checking status" spinner too brief |
| F3 | Present modal: select license ("Selected: x of y") | Wait | | 48-present-select.png, 48b-present-selected | yes |
| F4 | Present modal: requested vs optional attributes | "Continue" | | 49-present-attributes | yes |
| F5 | Success "The presentation succeeded" → Presentations tab | "Share" | | 50-present-success.png | yes |
| F6 | Web: verification result | Back in the browser: the result appears on the request page | | 51-web-verify-result.png | yes |
| F7 | Decline from the modal | New request (F1) → `open_url` → Cancel/close → web shows "declined" | | 52-present-declined.png, 53-web-declined | yes |
| F8 | Present modal "None of your licenses can be presented now" / "You have no license stored…" | Open a request link when the only license is revoked, or before section D | Optional | 54-present-none.png, 54b-present-no-license | yes |

### G. Presentations tab and history

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| G1 | Presentations: empty | Presentations tab before F (do this right after A15) | | 55-presentations-empty.png | yes |
| G2 | Presentations: list "Active presentations / Records: N" | Presentations tab after F | | 56-presentations-list.png | yes |
| G3 | Presentation details | Tap a row | | 57-presentation-detail.png | yes |
| G4 | Manage mode (select, "Archive") | "Manage" → select one | | 58-presentations-manage.png | yes |
| G5 | Archived snackbar | "Archive" → "The presentation has been archived" | | 59-presentation-archived.png | yes |
| G6 | History: empty | History tab right after A15 | | 60-history-empty.png | yes |
| G7 | History: list (License added, Presentation made, …) | History tab after D/F | | 61-history-list.png | yes |

### H. Verifying someone else's license on the phone

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| H1 | Verify tab: connecting → QR "Waiting for the holder…" with "valid until" and "New request" | Verify tab | Backend up | 62-verify-qr.png | yes |
| H2 | Verify: expired request | Wait until the request expires (the "valid until" time) | | 63-verify-expired.png | yes |
| H3 | Verify: result (Valid) + "Show verification details" | Needs a second wallet to scan H1. **Not reachable on one simulator.** Alternative: boot the second allowed simulator **iPhone 18 Pro** with its own wallet and license, read the verify link from H1's QR (not exposed as text). Likely mark "not captured". | 2nd device | 64-verify-result.png, 64b-…, 64c-verify-details | yes |
| H4 | Guest verify (no wallet) | Login → "Verify a license without signing in" → same Verify screen with the note "…not stored anywhere" | | 65-verify-guest.png, 65b-verify-guest-from-sign-in | yes (both entry buttons) |
| H5 | Verify offline: scan holder's QR | Verify → "Scan the holder's QR code" → scanner. The offline result screen (VerifyOffline) needs a scanned exchange QR from another phone, so it is **not reachable** in the simulator. | | 29-scanner (same scanner screen) | yes (shared scanner screen; offline result unreachable) |

### I. Present phone-to-phone (no server)

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| I1 | Present: "Opening the exchange…" → QR "Waiting for the verifier…" | Licenses → "Present to a verifier" | License; Wi-Fi | 67-present-p2p-qr | yes |
| I2 | Present: error "The phone is not on a Wi-Fi network…" / "The exchange could not be opened" | Appears if the simulator has no Wi-Fi interface. Capture whichever appears. | | 68-present-p2p-error.png | no: simulator had a network, error never shown |
| I3 | Request view / sending / done (shared, declined, timed out) | Needs a verifier phone to scan I1. **Not reachable** with one simulator, except "timed out" if you wait. | 2nd device | 68, 68b, 69b, 69c, 69-present-p2p-timeout | yes (web console as verifier) |

### J. Identities (DIDs)

| # | Screen / state | Path | Prereq | File | Covered |
| --- | --- | --- | --- | --- | --- |
| J1 | My identities: empty or list | ⋮ → "Manage DIDs" | | 70-dids | yes |
| J2 | After "Add a DID" | Tap "Add a DID" | Backend (EBSI mock) | 71-dids-added.png | no: DID is created automatically, no "Add a DID" shown |

### K. Organisation profile (issuer/verifier on the phone)

| # | Screen / state | Path | Prereq | File | Covered |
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

### Not screens / not reachable (document as such)

| Item | Reason |
| --- | --- |
| `SplashScreen` route | Registered but never navigated to. Only the native splash image shows at launch. |
| `Modal` route | Declared in the route list without a screen. |
| Camera preview with live scanning | The simulator has no camera. The guide uses deep links instead (see above). |
| Verify result screens (H3), offline verifier (VerifyOffline), phone-to-phone request/approval (I3) | Need a second phone to scan the first phone's QR code. |
| Org "Accreditation revoked" login (K11) | Would revoke the seeded TI's accreditation. |
