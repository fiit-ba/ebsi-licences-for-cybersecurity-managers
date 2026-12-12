# Atest back-office console: user manual

The web console of the register of professional licenses: issuing, lifecycle, verification, governance, accreditation, audit and account administration. The holder's app is described in the [mobile manual](../mobile/README.md).

For the shared concepts, roles and complete certificate journey, read [How Atest works](../overview/README.md), also supplied as **atest-system-overview.pdf**.

This manual says *certificate*; the mobile app and some screens say *license* or *licence*. **RootTAO** is the top authority, a **TAO** is an organisation it selects, and a **TI** is a certification body that issues certificates.

Names, numbers and codes in the pictures are examples. Where a picture shows only the page content, the side menu was left out.

## Contents

1. [Signing in](#signing-in)
2. [Registering an organisation](#registering-an-organisation)
3. [Password recovery](#password-recovery)
4. [Roles and the side menu](#roles-and-the-side-menu)
5. [Issuing a certificate](#issuing-a-certificate)
6. [Certificate lifecycle](#certificate-lifecycle)
7. [Verification](#verification)
8. [Governance](#governance)
9. [Schemas](#schemas)
10. [Accreditation](#accreditation)
11. [Audit](#audit)
12. [Account administration](#account-administration)

## Signing in

This section is for everyone who uses the console. Open the console address in a browser; the sign-in screen appears on any page while you are signed out. A session lasts 15 minutes from the moment you sign in.

<img src="images/00-sign-in-slovak.png" alt="Slovak is the default language" width="760">

*Figure 1. Slovak is the default language*

When you open the console for the first time, the sign-in screen is in Slovak. The left half describes the register; the form on the right lets you sign in or register an organisation.

Click **EN** in the **SK / EN** switch at the top right to change the language to English. The rest of this manual shows the English screens.

<img src="images/01-sign-in.png" alt="Sign in" width="760">

*Figure 2. Sign in*

This is the sign-in form of the console. It has two tabs: **Sign in** for existing accounts and **Registration** for organisations that have received an invitation.

Enter your **User** name and **Password**, then click **Sign in**. The console opens on the first page your account may use.

<img src="images/02-sign-in-empty.png" alt="Empty fields" width="760">

*Figure 3. Empty fields*

You clicked **Sign in** with the user name or the password missing, so the console shows *Username and password are required.* Nothing was sent for checking.

Fill in both fields and click **Sign in** again.

<img src="images/03-sign-in-wrong.png" alt="Wrong user name or password" width="760">

*Figure 4. Wrong user name or password*

The console could not match the user name and password you entered, or the account has been deactivated, so it shows *No active account found with the given credentials*. For security, it does not say which of these was the cause.

Check the spelling and keyboard language, then try again. If you have forgotten your password, see *Password recovery*; if the account was deactivated, ask your administrator.

<img src="images/09-sign-in-notices.png" alt="Requests waiting for you" width="760">

*Figure 5. Requests waiting for you*

Right after you sign in, a box at the top of the page lists open requests to suspend, revoke or reinstate certificates in your scope. Each request shows who proposed it and when, and a badge says whether it *awaits your approval*, *awaits a second approver* or is a *vote on chain*.

Click a request to go straight to where it is decided: **Lifecycle** for an approval, **Governance** for an on-chain vote. Click **Close** to hide the box.

*How to get there:* sign in while there are open status requests in your scope.

<img src="images/150-governance-alerts.png" alt="Governance alerts" width="760">

*Figure 6. Governance alerts*

When something happens on the ledger that concerns your organisation, a box headed **Governance alerts** with a count appears at the top of every page. Each alert says what happened and when, for example that the supervisory authority asked for a suspension, that a decision lapses soon, that a signature stopped counting or that a TI's accreditation ends. The box refreshes about once a minute.

Click **Read** to dismiss one alert or **Mark all as read** to dismiss them all. This guide's pictures were taken with the alerts marked as read, except where they are the subject.

<img src="images/10-session-expired.png" alt="Session expired" width="760">

*Figure 7. Session expired*

Your session ended and the console returned you to the sign-in screen. The message mentions inactivity, but a session ends **15 minutes after you sign in**, even if you are working.

Sign in again. Finish longer tasks, such as filling in a certificate, within the session, or copy your entries before the time runs out.

> **Note:** Anything you have typed but not yet sent is lost when the session ends.

<img src="images/135m-sign-in-too-many.png" alt="Too many attempts" width="760">

*Figure 8. Too many attempts*

Too many sign-in attempts came from your network address in a short time (by default 30 per minute), so the console shows *Request was throttled.* and refuses further attempts for now. This protects accounts against password guessing.

Wait a minute and sign in again. If several colleagues share one network address and this happens often, ask your system operator to review the limit.

<img src="images/12-console-slovak.png" alt="Console in Slovak" width="760">

*Figure 9. Console in Slovak*

After you sign in, you can still change the language at any time. The page switches language at once and keeps what you were doing.

Use **SK / EN** at the bottom of the side menu, next to **Sign out**.

<img src="images/11-blockchain-unavailable.png" alt="Blockchain unavailable" width="760">

*Figure 10. Blockchain unavailable*

The **Blockchain** box at the bottom of the side menu shows a red dot and *unavailable* because the console cannot reach the ledger. The rest of the page still loads, but anything that reads or writes the ledger, such as governance votes, may fail.

Wait and reload the page. If the problem lasts, report it to your system operator.


## Registering an organisation

This section is for a TAO selected by the RootTAO, or a TI selected by a TAO. The selected organisation receives a one-time invitation and uses it to create its own account on the **Registration** tab.

<img src="images/04-registration.png" alt="Registration form" width="760">

*Figure 11. Registration form*

On this form an invited organisation creates its sign-in details. The invitation proves that the organisation was selected; it works once and is valid for 14 days by default.

Enter the **Invitation** code, choose a **Username** (letters, digits and `@.+-_`) and a password of 15–128 characters, repeat it, and click **Register**. Weak or predictable passwords are refused even if they are long enough.

*How to get there:* sign-in screen → **Registration**.

<img src="images/05-registration-mismatch.png" alt="Passwords differ" width="760">

*Figure 12. Passwords differ*

The two password fields do not contain the same text, so the console shows *The passwords do not match.* and does not register the organisation.

Type the same password into **Password** and **Repeat the password**, then click **Register** again.

<img src="images/06-registration-weak-password.png" alt="Password too weak" width="760">

*Figure 13. Password too weak*

The invitation is valid, but the password is too short or too easy to guess, so the console refuses it with *Use 15 to 128 characters and choose a less predictable password or a longer phrase with unrelated words.*

Choose a longer password, for example a phrase of several unrelated words, and click **Register** again.

<img src="images/07-registration-bad-invitation.png" alt="Invitation not valid" width="760">

*Figure 14. Invitation not valid*

The console cannot accept the invitation because it is wrong, has already been used or has expired.

Check that you typed the code exactly. If it is correct, ask whoever selected you (the RootTAO or your TAO) for a new invitation.

<img src="images/08-registration-success.png" alt="Registered" width="760">

*Figure 15. Registered*

Registration succeeded: the console shows *The organisation … is registered. Please sign in.* and returns to the **Sign in** tab with your new user name filled in.

Enter your password and click **Sign in**.


## Password recovery

This section is for users who have forgotten their password. Open `/password_reset/` on the console address; the sign-in screen has no link to it. Recovery works only if your installation has e-mail enabled. The link in the e-mail is valid for 24 hours by default, and a new password needs 15–128 characters.

<img src="images/13-password-reset-request.png" alt="Ask for a link" width="760">

*Figure 16. Ask for a link*

On this page you ask the console to send a password reset link to the e-mail address of your account.

Enter the **Email** address of your account and click **Send the link**. **Back to sign-in** returns to the sign-in screen.

*How to get there:* type `/password_reset/` after the console address.

<img src="images/14-password-reset-unavailable.png" alt="Recovery switched off" width="760">

*Figure 17. Recovery switched off*

Your installation does not send e-mail, so password recovery is switched off and the page answers *Not found.*

Ask an administrator to set a new password for you in account administration.

<img src="images/15-password-reset-sent.png" alt="Link sent" width="760">

*Figure 18. Link sent*

The console accepted the request and shows *If the account is eligible for recovery, you will receive an email with a link.* The answer is the same whether or not the account exists, so nobody can use this page to find out which addresses are registered.

Open the e-mail and follow the link within 24 hours. No e-mail arrives for an unknown address, a deactivated account or an account of an organisation whose accreditation was revoked.

<img src="images/16-password-reset-link-invalid.png" alt="Link invalid or expired" width="760">

*Figure 19. Link invalid or expired*

The link you opened is not valid: it is incomplete, has already been used, has expired, or the account changed after the link was sent. The console shows *The password recovery link is invalid or expired.*

Ask for a new link on `/password_reset/`. If you copied the link by hand, check that it is complete.

<img src="images/17-password-reset-new.png" alt="Choose a new password" width="760">

*Figure 20. Choose a new password*

The link is valid, and you can now set a new password for your account.

Enter the **New password** (15–128 characters, hard to guess), repeat it in **Confirm the new password** and click **Change password**.

*How to get there:* open the link from the password reset e-mail.

<img src="images/18-password-reset-mismatch.png" alt="Passwords differ" width="760">

*Figure 21. Passwords differ*

The two password fields do not match, so the console shows *The passwords do not match.* and keeps your old password.

Type the same password into both fields and click **Change password** again.

<img src="images/19-password-reset-complete.png" alt="Password changed" width="760">

*Figure 22. Password changed*

Your password has been changed and the console shows *Your password was changed. Sign in with the new password.*

Click **Back to sign-in** and sign in with the new password.


## Roles and the side menu

This section explains which pages each account sees. The side menu shows only what your account may do. Roles are given by account groups, which an administrator assigns in account administration:

| Group | Menu entries |
| --- | --- |
| `plr_issuer` | Issuance, Lifecycle, Governance |
| `plr_status_manager` | Lifecycle, Governance |
| `plr_verifier` | Verification, Governance |
| `plr_auditor` | Lifecycle, Governance, Schemas, Audit |
| `plr_rtao`, `plr_tao` | Lifecycle, Governance, Schemas, Accreditation |

The groups `plr_governance_a` and `plr_governance_b` give the voting roles A and B. At the bottom of the menu are the blockchain status, the contract address with a copy button, your account (with your place in the trust chain, such as **TI** or **TAO**, and your organisation), the language and **Sign out**.

<img src="images/111-console-no-role.png" alt="An account with no role" width="760">

*Figure 23. An account with no role*

Your account belongs to none of the registry groups, so the side menu offers only **Governance**, which everyone can read. A note at the top says *You have no registry role.* and lists the groups that give one.

Ask an administrator to add your account to the group that matches your work, then sign in again.

*How to get there:* sign in with an account that is in no registry group.


## Issuing a certificate

This section is for certification bodies (TI) with the `plr_issuer` group. In **Issuance** you register a certificate and hand it over to the holder as a QR code plus a separate PIN. What the holder does is described in the [mobile manual](../mobile/README.md#receiving-a-license).

<img src="images/20-issue-form-empty.png" alt="Issue form" width="760">

*Figure 24. Issue form*

The **Issue certificate** form registers a new certificate under the number your organisation gives it. Above the form you see how long your organisation is accredited; some fields are fixed by the certificate schema (for example **Role** and **ECSF role profile**): they are shown shaded and cannot be edited.

Enter your **Internal holder reference** (a file or case number, never the holder's name), optionally **Valid until**, then the certificate fields, and click **Issue certificate**. For the Cybersecurity Manager Licence, validity starts on **Date of issue**. If **Valid until** is empty, it ends three years after that date. Collecting the certificate later does not extend this period.

*How to get there:* side menu → **Issuance**.

<img src="images/21-issue-missing-fields.png" alt="Required field missing" width="760">

*Figure 25. Required field missing*

You clicked **Issue certificate** while a required field was empty. The browser points to the first such field with *Please fill out this field.* and nothing is sent.

Fill in that field and any other required fields (those without *(optional)*), then click **Issue certificate** again.

<img src="images/22-issue-past-date.png" alt="Validity date in the past" width="760">

*Figure 26. Validity date in the past*

**Valid until** is set to a date in the past. Such a certificate could never be collected, so the browser refuses the date and says from which day it may start.

Choose today or a later date that is after the validity start, or leave **Valid until** empty for the default end date, three years after **Date of issue** for the Cybersecurity Manager Licence.

<img src="images/21b-issue-invalid-fields.png" alt="Fields rejected by the schema" width="760">

*Figure 27. Fields rejected by the schema*

The server checked the values against the certificate schema and refused some of them. The console shows *The certificate does not fit the scheme. Check the highlighted fields.* and outlines those fields in red.

Correct the highlighted fields (for example a value that is too short or a number out of range) and click **Issue certificate** again.

<img src="images/24-issue-duplicate-number.png" alt="Number already used" width="760">

*Figure 28. Number already used*

Your organisation has already issued a certificate with this **Certificate number**, so the console refuses the new one. Every certificate of one TI needs its own number.

Enter an unused number. If you wanted to replace a certificate the holder has not collected, use **New offer** in **Lifecycle** instead.

<img src="images/23-issue-offer-ready.png" alt="Offer ready" width="760">

*Figure 29. Offer ready*

The certificate is registered and **Hand over to the wallet** shows the offer: a QR code and a **PIN for the holder**. The offer is for this one certificate, works once and expires after 60 minutes by default (the exact time is shown).

Let the holder scan the QR code in the Atest app and give them the PIN **by another channel**, for example in person or by phone. **Record in the certificate registry** shows the certificate number; the record itself is created when the holder collects the certificate.

> **Note:** The PIN is shown only now; the console does not keep it. After five wrong PINs the offer lapses; create a new one with **New offer** in **Lifecycle**.

<img src="images/129m-issue-two-types.png" alt="Several certificate types" width="760">

*Figure 30. Several certificate types*

Your TAO has allowed your organisation to issue more than one kind of certificate, so the form starts with **Kind of certificate**. The fields below change to match the kind you choose.

Choose the **Kind of certificate** first, then fill in the form.

*How to get there:* side menu → **Issuance**, as a TI allowed more than one certificate schema.

<img src="images/130m-issue-no-type.png" alt="No certificate type allowed" width="760">

*Figure 31. No certificate type allowed*

Your organisation has not been given any certificate schema yet, so the form has no fields and **Issue certificate** is disabled. The page says *Your organization may not issue any certificate schema yet.*

Ask your TAO to allow at least one schema for your organisation (see *Allowed certificate types* under *Accreditation*).

*How to get there:* side menu → **Issuance**, as a TI with no allowed schema.

<img src="images/26-issue-ebsi-pending.png" alt="Accreditation in EBSI: pending" width="760">

*Figure 32. Accreditation in EBSI: pending*

This panel shows what your organisation must still do in EBSI before verifiers trust its certificates. The badge *waiting to be stored in the TIR* and the *no* marks in **In the DID document** show the steps that are not done yet.

Using your organisation's own DID wallet (not the holder's app), add the listed keys to your DID document and store the accreditation in the Trusted Issuers Registry; **Download the accreditation (.jwt)** and **Copy** give you the accreditation. Then click **Check in EBSI**.

*How to get there:* side menu → **Issuance** → **Accreditation in EBSI**.

<img src="images/27-issue-ebsi-accredited.png" alt="Accreditation in EBSI: done" width="760">

*Figure 33. Accreditation in EBSI: done*

After **Check in EBSI**, the console found the keys in your DID document and your accreditation in the Trusted Issuers Registry. All steps are marked as done, and verifiers can follow the accreditation chain to your organisation.

No further action is needed. The console signs for your organisation with these keys, so keep them in your DID document while you issue certificates.

<img src="images/28-issue-accreditation-ending.png" alt="Accreditation ending soon" width="760">

*Figure 34. Accreditation ending soon*

Your organisation's accreditation ends in 30 days or less, so the form shows the end date and the days remaining. You can still issue certificates until then.

Ask your TAO to extend the accreditation before it ends.

*How to get there:* side menu → **Issuance**, when 30 days or less of accreditation remain.

<img src="images/29-issue-accreditation-ended.png" alt="Accreditation ended" width="760">

*Figure 35. Accreditation ended*

Your organisation's accreditation has ended, so **Issue certificate** is disabled and a red message gives the end date. Verifiers no longer accept the certificates you issued while your accreditation lasted: they report the issuer as *untrusted* until the accreditation is renewed (see *Verification results*).

Ask your TAO to renew the accreditation with a new end date; issuing is then possible again.

*How to get there:* side menu → **Issuance**, after the accreditation end date.


## Certificate lifecycle

This section is for status managers (`plr_status_manager`) and for those who only view or emergency-suspend certificates: TIs, TAOs, the RootTAO and auditors. Suspension, revocation and reinstatement follow the **four-eyes principle**: one status manager proposes, another approves. A collected certificate's status changes when the governance contract executes the decision. For permanent revocation, the time lock starts when the required signer quorum is reached, and must pass before execution; it is 24 hours by default. A TI whose accreditation has ended can still suspend and revoke, but cannot reinstate. The supervisory authority (the RootTAO) does not propose changes itself: it asks the TI, see *Supervisory authority requests* below. The list covers the whole register and the page refreshes itself every few seconds.

<img src="images/31-lifecycle-list.png" alt="Overview" width="760">

*Figure 36. Overview*

**Lifecycle** shows counters of certificates by status, **Pending proposals** waiting for a decision, and **Issued certificates**. Each row offers only the actions its status and your roles allow; *not collected* means the holder has not picked the certificate up yet.

Use **Status** and **Search certificate** (number, internal reference or technical ID) and click **Search** to narrow the list. **Load more** shows further certificates when there are many.

*How to get there:* side menu → **Lifecycle**.

<img src="images/32-lifecycle-filter-suspended.png" alt="Filter by status" width="760">

*Figure 37. Filter by status*

The list now shows only the certificates with the chosen status, here *suspended*. The counters at the top still count the whole register.

Choose another **Status** and click **Search** to change the filter, or choose *all* to see every certificate again.

<img src="images/33-lifecycle-no-match.png" alt="No match" width="760">

*Figure 38. No match*

No certificate matches the search text and status, so the list shows *No certificate matches this filter.*

Check the number or reference you typed. Click **Clear** to remove the filter and show all certificates again.

<img src="images/30-lifecycle-new-organisation.png" alt="What another certification body sees" width="760">

*Figure 39. What another certification body sees*

A different TI sees the same list, including other bodies' certificates and their internal references. Its rows offer **Suspend** and **Revoke** on other bodies' certificates too, but **Emergency suspend** appears only on its own.

*How to get there:* sign in as a status manager of another TI → side menu → **Lifecycle**.

<img src="images/34-lifecycle-suspend-form.png" alt="Propose a suspension" width="760">

*Figure 40. Propose a suspension*

Clicking **Suspend** on a valid certificate opens a form under the row. The reason and the note stay in the back office; only a sealed fingerprint of them goes on chain, so an auditor can later verify the reason.

Choose a **Reason**, optionally add a **Note** (for example a decision or case number), and click **Propose**. **Revoke** and **Reinstate** work the same way.

<img src="images/35-lifecycle-reason-other-note.png" alt="Reason "other" needs a note" width="760">

*Figure 41. Reason "other" needs a note*

You chose *other reason*, so the note becomes **Note (required)** and the proposal cannot be sent without it.

Describe the reason in the note, then click **Propose**.

<img src="images/37-lifecycle-proposed.png" alt="Proposed" width="760">

*Figure 42. Proposed*

The proposal is recorded and appears in **Pending proposals**; the message says that another status manager must approve it. A proposal on its own changes nothing, and the certificate row shows *awaiting approval*.

You cannot approve your own proposal (**Approve** is greyed out), but you can withdraw it with **Reject**.

> **Note:** **Reject** acts immediately, without a confirmation.

<img src="images/38-lifecycle-approver-view.png" alt="Second person's view" width="760">

*Figure 43. Second person's view*

A second status manager sees the proposal with **Approve** and **Reject** enabled. Their approval completes the four-eyes principle.

Check the certificate, the reason and who proposed it, then click **Approve** or **Reject**.

*How to get there:* sign in as another status manager → side menu → **Lifecycle**, or click the request in the box shown after sign-in.

> **Note:** **Reject** acts immediately, without a confirmation.

<img src="images/40-lifecycle-rejected.png" alt="Rejected" width="760">

*Figure 44. Rejected*

The proposal was rejected and disappears from **Pending proposals**. The console shows *The proposal has been rejected; the certificate stays unchanged.*

If the change is still needed, propose it again.

<img src="images/36-lifecycle-emergency-form.png" alt="Emergency suspension" width="760">

*Figure 45. Emergency suspension*

**Emergency suspend** lets one person suspend a certificate at once, without a second approver, for example after a reported key compromise. It is available only to the issuing TI's own account (the one the TI registered with) when it is in `plr_status_manager`, to the TAO that selected that TI, and to the RootTAO. Other staff accounts of the TI do not see it, even in `plr_status_manager`.

Choose a **Reason**, optionally add a note, and click **Suspend now**. Lifting the suspension needs a normal, approved reinstatement.

<img src="images/41-lifecycle-emergency-done.png" alt="Suspended at once" width="760">

*Figure 46. Suspended at once*

The certificate is suspended immediately and the console shows *… is suspended.* Verifiers now see it as **SUSPENDED**.

The row now offers **Reinstate** and **Revoke**, both of which go through the four-eyes principle.

<img src="images/43-lifecycle-reinstate-form.png" alt="Propose reinstatement" width="760">

*Figure 47. Propose reinstatement*

**Reinstate** on a suspended certificate opens a proposal form to make it valid again. It works like the suspension form: it needs a reason and a second person's approval.

Choose a **Reason** (for example *the reason for the suspension no longer applies*), optionally add a note, and click **Propose**.

<img src="images/44-lifecycle-approved.png" alt="Approved" width="760">

*Figure 48. Approved*

The second status manager approved the proposal. The console shows *Approved. The change takes effect when the governance contract confirms it*; until then the certificate keeps its old status.

The approval adds the second signature on chain. The back office executes the decision on its own as soon as any time lock has passed, and the certificate's status changes; nobody needs to click **Execute**. If a decision stays *approved* after its time lock, a signer can execute it with **Execute** in **Governance** → **On-chain proposals**.

<img src="images/128m-lifecycle-revoked-expired.png" alt="Revoked, expired and unreadable certificates" width="760">

*Figure 49. Revoked, expired and unreadable certificates*

Revoked and expired certificates are final, so their rows show no actions. A red warning appears when some certificates cannot be shown because their data could not be decrypted; those cannot be managed until the problem is fixed.

If you see the red warning, contact your system operator.

*How to get there:* side menu → **Lifecycle**, when the register holds revoked, expired or unreadable certificates.

<img src="images/46-lifecycle-new-offer.png" alt="New offer" width="760">

*Figure 50. New offer*

**New offer** on a certificate that has not been collected creates a fresh QR code and PIN, for example when the first offer expired or the PIN was entered wrongly five times. The previous offer stops working.

Hand over the new QR code and PIN as described in *Offer ready*. Only the TI that issued the certificate can create a new offer.

> **Note:** The PIN is shown only now; the console does not keep it.


### Supervisory authority requests

The supervisory authority (the RootTAO account) does not open decisions on the ledger. For a valid or suspended certificate its rows offer **Ask the TI to suspend** and **Ask the TI to revoke**. The TI's status managers then decide whether to open a case.

<img src="images/151-lifecycle-ask-ti-form.png" alt="Ask the TI" width="760">

*Figure 51. Ask the TI*

The form is titled *Request to the TI* with the action and the certificate. Choose a **Reason**, optionally add a **Note**, and click **Ask the TI**; **Cancel** closes the form. The TI receives the request, and its key opens the case.

*How to get there:* sign in as the supervisory authority → **Lifecycle** → **Ask the TI to suspend** or **Ask the TI to revoke** on a certificate.

<img src="images/152-lifecycle-ask-ti-sent.png" alt="Request sent" width="760">

*Figure 52. Request sent*

The console confirms that the request was sent. A panel **Supervisory authority requests** now lists the request with its status, for example *awaiting the TI's answer*. The panel appears only while requests exist.

<img src="images/150-governance-alerts.png" alt="TI view of the requests" width="760">

*Figure 53. The TI sees the request*

A status manager of the TI sees a governance alert and, in **Supervisory authority requests**, the request with **Open a case** and **Decline…**.

<img src="images/153-lifecycle-ti-decline.png" alt="Decline a request" width="760">

*Figure 54. Decline a request*

**Decline…** asks **Why**; the answer is required, and **Decline** stays disabled until you write it. The supervisory authority is alerted and sees the answer next to the request.

<img src="images/154-lifecycle-case-opened.png" alt="Case opened" width="760">

*Figure 55. Case opened*

**Open a case** turns the request into a proposal under **Pending proposals** and shows *The case is open. Another status manager must approve it.* The request's status becomes *the TI opened a case, awaiting the second approver*.

<img src="images/155-lifecycle-case-approved.png" alt="Case approved" width="760">

*Figure 56. Case approved*

A second status manager approves the proposal. The request then reads *proposal #N on chain … sign or veto it in Governance*: the contract's quorum, where the supervisory authority signs or vetoes the decision, takes it from here.

> **Note:** A certificate revoked before the holder collected it keeps a suspended record on the ledger, and its revocation goes through the same quorum and time lock. The row reads *revocation pending on the ledger*, or *ledger revocation stopped* with **Open the revocation again** if it was vetoed. The picture series above uses a collected certificate.

## Verification

This section is for verifiers (`plr_verifier`). In **Verification** you check a certificate that a holder presents from the Atest app, either by showing a request QR code to the holder or by reading the QR code on the holder's phone.

<img src="images/47-verify-start.png" alt="Start" width="760">

*Figure 57. Start*

The page offers two ways to verify: **Verify a certificate** creates a request for the holder to scan, and **Verify from the holder's phone** reads a code the holder shows. **How to try it** at the bottom summarises what the holder does; the **Presentations** tab in the wallet lists presentations already made and is where the holder can withdraw them.

Click **Request a presentation** to start the first way.

*How to get there:* side menu → **Verification**.

<img src="images/48-verify-waiting.png" alt="Waiting for the holder" width="760">

*Figure 58. Waiting for the holder*

The console created a presentation request and shows it as a QR code, with *Waiting for the holder…* below. The result appears on this page by itself once the holder answers.

Ask the holder to open the **Licenses** tab in the Atest app, tap **Scan**, scan this code and confirm. **New request** starts again with a fresh code.

<img src="images/49-verify-result-valid.png" alt="VALID" width="760">

*Figure 59. VALID*

The holder presented a certificate that meets every condition, so the result is **VALID**. Below it you see each validity condition, the presented data, the issuer and signature, the accreditation chain and the certificate's standing on the governance contract.

Accept the certificate. Compare the presented data, such as the name, with the person in front of you.

<img src="images/51-verify-result-suspended.png" alt="SUSPENDED" width="760">

*Figure 60. SUSPENDED*

The certificate is genuine, but it is currently suspended, so the result is **SUSPENDED**. A suspension is temporary, but while it lasts the certificate is not valid.

Do not accept the certificate. The holder should contact the body that issued it.

<img src="images/50-verify-result-invalid-signature.png" alt="INVALID_SIGNATURE" width="760">

*Figure 61. INVALID_SIGNATURE*

The certificate's signature is wrong or the key does not belong to the issuer, so the result is **INVALID_SIGNATURE**. This usually means that the certificate was altered. Its data is not shown, because it cannot be attributed to the issuer.

Do not accept the certificate.

<img src="images/121m-verify-result-revoked.png" alt="REVOKED" width="760">

*Figure 62. REVOKED*

The certificate has been revoked, so the result is **REVOKED**. Revocation is permanent.

Do not accept the certificate.

<img src="images/127m-verify-result-data-deleted.png" alt="Presented data deleted" width="760">

*Figure 63. Presented data deleted*

The result and its evidence remain, but **Presented data** now says *No longer shown*. The console keeps the presented data only for a short time, 15 minutes after the verification by default.

If you need the data again, ask the holder for a new presentation.

*How to get there:* open a verification result older than the retention time.

<img src="images/52-verify-declined.png" alt="Holder declined" width="760">

*Figure 64. Holder declined*

The holder refused the request in the app, so no certificate was presented and the console shows *The holder declined the request in the wallet.*

Ask the holder why. To try again, click **New request**.

<img src="images/53-verify-expired.png" alt="Request expired" width="760">

*Figure 65. Request expired*

Nobody answered the request in time, so it expired and the console shows *The request expired without an answer. Create a new one.*

Click **New request** and ask the holder to scan the new code promptly.

### Verification results

| Result | Meaning |
| --- | --- |
| **VALID** | All conditions are met. The only result that allows the certificate to be accepted. |
| **SUSPENDED** | Temporarily not valid; it can be reinstated. |
| **REVOKED** | Permanently not valid. |
| **EXPIRED** | The validity period has ended. |
| **NOT_YET_VALID** | The validity period has not started. |
| **UNTRUSTED_ISSUER** | The issuer's accreditation chain is missing or invalid, or the certificate registry no longer counts the issuer as accredited, for example after its accreditation ended. |
| **INVALID_SIGNATURE** | The signature is wrong or the key does not belong to the issuer. |
| **STATUS_UNAVAILABLE** | The registry record or the issuer's accreditation cannot be read. This never means valid. |
| **INDETERMINATE** | The verification could not be completed, for example because the dates on the certificate do not agree, the schemas it names are inconsistent, or the registry does not count the certificate as valid. |

### The holder withdrew the data

<img src="images/160-verify-holder-withdrew.png" alt="Holder withdrew the data" width="760">

*Figure 66. The holder withdrew the data*

The holder revoked access to the presented data in the Atest app, so the verification service deleted it. Instead of the data the page says *On … the holder withdrew access to the data, and they were deleted. The result and its evidence remain.* The verdict and the evidence stay as they were.

While data is shown the page checks every few seconds, so the message appears without a reload. Data that the holder does not withdraw is deleted at the deadline shown under **Presented data**.

### Verify from the holder's phone

This works without a request from this page: the holder taps **Present to a verifier** on the **Licenses** tab of the app and shows a QR code, and the console connects to the phone over the same network. The phone's QR code is valid for 2 minutes.

<img src="images/54-verify-phone-camera-error.png" alt="No camera" width="760">

*Figure 67. No camera*

You clicked **Scan with the camera**, but the browser has no camera or was not allowed to use it, so the console shows *The camera is not available. Upload a photo of the QR code or paste what it says.*

Click **Upload an image of the QR code** and choose a photo of the holder's code, or paste its text into **What the QR code says**. You can also allow camera access in the browser and try again.

<img src="images/55-verify-phone-no-qr.png" alt="No QR code in the picture" width="760">

*Figure 68. No QR code in the picture*

The image you uploaded contains no readable QR code, so the console shows *No QR code was found in the image.*

Take a sharper photo in which the whole code is visible and upload it again.

<img src="images/56-verify-phone-invalid-code.png" alt="Not a wallet code" width="760">

*Figure 69. Not a wallet code*

The text in **What the QR code says** is not a code from the Atest app's **Present to a verifier**, so the console refuses to connect.

Ask the holder to show the code from **Present to a verifier** and read it again, rather than another QR code from the phone.

<img src="images/139-verify-phone-waiting.png" alt="Waiting for the holder's confirmation" width="760">

*Figure 70. Waiting for the holder's confirmation*

The console reached the holder's app and sent the request. It shows *The wallet has the request. Waiting for the holder to confirm it with the PIN…*

Ask the holder to check the request in the app and confirm it with their PIN.

<img src="images/140-verify-phone-result.png" alt="Result from the phone" width="760">

*Figure 71. Result from the phone*

The holder confirmed, and the console shows the result in the same form as for a request from this page.

Read the result as described in *Verification results*; only **VALID** allows you to accept the certificate.

<img src="images/141-verify-phone-declined.png" alt="Declined on the phone" width="760">

*Figure 72. Declined on the phone*

The holder tapped **Decline** in the app, so no certificate was presented.

Ask the holder why. To try again, the holder shows a new code from **Present to a verifier**.

<img src="images/142-verify-phone-address-refused.png" alt="Phone address not allowed" width="760">

*Figure 73. Phone address not allowed*

The phone's network address is outside the networks the console may connect to, so the console shows *… is outside the networks this verifier connects to*. By default only private networks (192.168.x.x or 10.x.x.x) are allowed.

Ask the holder to connect the phone to the same Wi-Fi as the console and show a new code. If your network uses other addresses, ask your system operator.


## Governance

This section is for everyone; **Governance** is in every side menu. It shows the governance contract that records status decisions on the ledger. Everyone can read it, but only signers vote. In **On-chain proposals** you click **Sign** to add your signature, **Execute** once enough roles have signed and any time lock has passed, or **Veto** to close the proposal. The back office executes approved status decisions on its own, also when the last signature came from an external signer wallet; rule changes wait for **Execute**. **Release** frees an expired proposal so that the certificate can be proposed again, and **Close** closes a rule change that has ended but is still open on the contract. A role signs a proposal only once. If an approved proposal loses its quorum, **Sign** appears again. When a new signature restores quorum, the time lock starts over. Each TAO has its own contract; the page shows the one of the TI you select.

<img src="images/80-governance-overview.png" alt="Overview" width="760">

*Figure 74. Overview*

**Governance** shows, for the selected **TI (issuer)**, the contract's signers and rules, your voting role, the **On-chain proposals**, **Contract rules** for rule changes and an **Audit check**. The data is read directly from the ledger.

Click **Refresh** to read the contract again. In **Voting**, choose **Vote as** to pick your role before signing.

*How to get there:* side menu → **Governance**.

<img src="images/92-governance-no-role.png" alt="No voting role" width="760">

*Figure 75. No voting role*

Your account is not in `plr_governance_a` or `plr_governance_b`, so **Role via the back-office** shows *You have no governance role.* You can read everything, but you cannot vote through the console, not even as an administrator.

Ask an administrator to add you to the group for role A or B. A supervisory authority votes with **External signer wallet** instead.

*How to get there:* sign in with an account without governance role A or B → side menu → **Governance**.

<img src="images/136m-governance-wallet-connect.png" alt="Connect a wallet" width="760">

*Figure 76. Connect a wallet*

**External signer wallet** lets a signer vote with a blockchain wallet in the browser, such as MetaMask, instead of a role held by the console. This is how the supervisory authority votes; it is not the holder's Atest app.

Click **Connect wallet** and approve the connection in the wallet.

*How to get there:* side menu → **Governance** → **External signer wallet**, in a browser with a wallet extension.

<img src="images/137m-governance-wallet-wrong-network.png" alt="Wrong network" width="760">

*Figure 77. Wrong network*

The connected wallet is on a different blockchain network than the contract, so it cannot vote.

Click **Switch network** and confirm the change in the wallet.

<img src="images/138m-governance-wallet-not-signer.png" alt="Not a signer" width="760">

*Figure 78. Not a signer*

The wallet account you connected is not one of the contract's signers, so its **role** shows *not a signer*. Such an account can only release expired proposals, which the contract allows anyone to do.

Connect the wallet account that holds a signer key, or ask the signer to vote.

<img src="images/156-governance-check-new-key.png" alt="Check a new key" width="760">

*Figure 79. Check a new key*

Once a wallet is connected, **Check a new key before adding it to a DID document** lets the supervisory authority test a key before it adds the key to a cosigner DID. Enter the key's address and click **Check the key**. If the key already belongs to a TI the console says *Do not use it* and names the TI, because the key would then sign for the TI instead of the cosigner; otherwise it confirms that the key belongs to none of the TIs.

<img src="images/82-governance-veto-confirm.png" alt="Veto a proposal" width="760">

*Figure 80. Veto a proposal*

Clicking **Veto** on a proposal asks for confirmation. A veto from one authorised signer closes the proposal immediately; the certificate stays unchanged and the same change can be proposed again.

Click **Veto proposal** to confirm, or **Cancel**.

<img src="images/83-governance-rule-change-a-decision-rule.png" alt="Change a decision rule" width="760">

*Figure 81. Change a decision rule*

**Contract rules** let you propose a change to the rules themselves. With **Change a decision rule** you set, for one kind of decision (**For**), the **Threshold**, the **Timelock (h)**, the **Required roles** and which roles **May veto**.

Adjust the values; the allowed range is shown next to each field. If nothing differs from the current rule, the console says *The rule already has this value.*

*How to get there:* side menu → **Governance** → **Contract rules** → **Change** → **Change a decision rule**.

<img src="images/84-governance-rule-replace-a-key-rotation.png" alt="Replace a key (rotation)" width="760">

*Figure 82. Replace a key (rotation)*

**Replace a key (rotation)** swaps one signer key for a new one, for example when a key may have been compromised. A key cannot veto its own replacement.

Choose the key to replace and enter the **New key's address**. For roles A and B, the new key must be a valid key of the TI's DID.

<img src="images/85-governance-rule-add-a-key.png" alt="Add a key" width="760">

*Figure 83. Add a key*

**Add a key** adds a further signer key to a role. A new key is a new way to reach the quorum, so this loosens the rules: the certification body's key opens the change, and its second key joins only after the supervisory authority has signed.

Choose the **Role** and enter the **New key's address**. A key that was removed or replaced earlier cannot be added again.

<img src="images/86-governance-rule-remove-a-key.png" alt="Remove a key" width="760">

*Figure 84. Remove a key*

**Remove a key** takes a signer key out of the contract. The console refuses the change if some rule could no longer be met without that key.

Choose the key to remove.

> **Note:** Removing a role's last key can leave it unable to veto a pending decision, even if the rules still give it that right. A removal approved before the decision reaches quorum may take effect during its time lock. To preserve the role's ability to veto, use **Replace a key (rotation)**.

<img src="images/87-governance-rule-change-how-long-proposals-stay-open.png" alt="Change how long proposals stay open" width="760">

*Figure 85. Change how long proposals stay open*

This change sets how many days a proposal stays open for signatures before it expires.

Enter **Proposal validity (days)** within the range shown, 1 to 90 days by default. The contract also requires at least one day beyond the longest time lock. An approved proposal can stay open longer to leave time for execution after its time lock; check the deadline shown on the proposal.

<img src="images/88-governance-rule-ready.png" alt="Change ready to propose" width="760">

*Figure 86. Change ready to propose*

The new value differs from the current rule, so **Propose the change** is enabled. A message says who may propose it: here *The certification body may propose this change on its own.* The supervisory authority never opens a rule change: the certification body's key opens it, and the supervisory authority signs or vetoes it. A change that loosens the rules is marked *loosens a rule* and waits for the supervisory authority's signature before the certification body's second key can sign.

Click **Propose the change**.

<img src="images/89-governance-rule-proposed.png" alt="Rule change proposed" width="760">

*Figure 87. Rule change proposed*

The rule change is now an on-chain proposal, shown as *rule change* in **On-chain proposals**. It takes effect only after enough roles have signed and it has been executed.

Other signers add their signatures with **Sign**; then click **Execute**.

<img src="images/90-governance-veto-rule-confirm.png" alt="Veto a rule change" width="760">

*Figure 88. Veto a rule change*

Clicking **Veto** on a rule change asks for confirmation. A veto from one authorised signer closes the rule change immediately; the same change can be proposed again later.

Click **Veto change** to confirm, or **Cancel**.

<img src="images/91-governance-rule-vetoed.png" alt="Vetoed" width="760">

*Figure 89. Vetoed*

The rule change is vetoed and closed; its status shows *vetoed* and the rules stay as they were.

No further action is possible on this proposal.

<img src="images/92b-governance-audit-check.png" alt="Audit check" width="760">

*Figure 90. Audit check*

**Audit check** confirms that an on-chain proposal belongs to a particular certificate, without the ledger revealing which certificate it is. The auditor obtains the issuer's DID and the certificate's identifier in **Audit**.

Enter the **Proposal ID**, **Issuer DID** and **Licence identifier**, then click **Verify the record key**.

*How to get there:* side menu → **Governance** → **Audit check** at the bottom of the page.


## Schemas

This section is for the RootTAO, TAOs and auditors. **Schemas** lists the kinds of certificates this installation uses, taken from EBSI's Trusted Schemas Registry. The page is read-only; a TAO gives schemas to TIs in **Accreditation**.

<img src="images/58-schemas.png" alt="Certificate schemas" width="760">

*Figure 91. Certificate schemas*

**Certificate schemas** lists each kind of certificate with its **Version**, **Status** (*in the TSR* or *retired*) and the number of **Organizations** allowed to issue it. A retired schema can no longer be used for new certificates. Retirement alone does not revoke existing certificates; they must still pass the normal signature, trust, date and status checks.

Click **Attributes** on a row to see its fields.

*How to get there:* side menu → **Schemas**.

<img src="images/59-schemas-attributes.png" alt="Attributes" width="760">

*Figure 92. Attributes*

The schema is expanded and lists every field of the certificate: its name, **Key**, **Kind**, whether it is **Required** and any **Default value**. Below the table you see when each version was read from the registry.

Click **Hide** to collapse the list.


## Accreditation

This section is for the RootTAO and TAOs. **Accreditation** manages the trust chain: the RootTAO selects TAOs, and a TAO selects certification bodies (TIs) and gives them the schemas they may issue. Before it can be selected, the organisation must register its DID with its own wallet.

<img src="images/74-accreditation-roottao.png" alt="RootTAO view" width="760">

*Figure 93. RootTAO view*

As the RootTAO you see **Select a TAO** and the table **Selected TAOs and their TIs**, which shows every TAO with the TIs it selected. Each TAO row offers **Schemas**, **EBSI** and **Revoke**.

To select a TAO, enter the **Organisation name**, the **Organization's DID**, optionally a contact e-mail, tick the **Schemas the TAO may give out**, and click **Select and create an invitation**.

*How to get there:* sign in as the RootTAO → side menu → **Accreditation**.

<img src="images/60-accreditation-tao.png" alt="TAO view" width="760">

*Figure 94. TAO view*

As a TAO you see **Select a TI** and the table **Selected TIs**. Unlike the RootTAO, you also set **Accredited until** for each TI (at most 5 years ahead by default).

Each registered TI row also offers **Cosigners** (see *Cosigners of a TI* below). Fill in the organisation's name and DID, **Accredited until** and the **Schemas the TI may issue**, then click **Select and create an invitation**. **Your accreditation in EBSI** shows your own organisation's status in EBSI.

*How to get there:* sign in as a TAO → side menu → **Accreditation**.

<img src="images/61-accreditation-did-not-registered.png" alt="DID not registered" width="760">

*Figure 95. DID not registered*

The console looked up the DID you entered and did not find it in EBSI's DID Registry, so it shows *The DID Registry does not know this DID.* An organisation can be selected only after its DID exists.

Check the DID for typing errors. If it is correct, the organisation must first register it with its own wallet.

<img src="images/62-accreditation-bad-email.png" alt="Invalid e-mail" width="760">

*Figure 96. Invalid e-mail*

The **Contact e-mail** is not a valid address, so the console shows *The contact e-mail is not valid.* and selects nobody.

Correct the address or leave the field empty; it is optional.

<img src="images/63-accreditation-invitation.png" alt="Invitation created" width="760">

*Figure 97. Invitation created*

The organisation is selected and a green box shows its invitation code, its validity and, for a TI, the accreditation end. The organisation uses the code on the console's **Registration** tab or in the app.

Copy the code now and hand it to the organisation by a secure channel. It works once and is valid for 14 days by default.

> **Note:** The code is shown only now; the register keeps only its fingerprint.

<img src="images/64-accreditation-waiting-registration.png" alt="Awaiting registration" width="760">

*Figure 98. Awaiting registration*

The organisation has not registered yet, so its row shows *awaiting registration* and until when the invitation is valid. If the invitation runs out, the row shows *invitation expired*.

Remind the organisation to register, or click **New invitation** if the code was lost or expired.

<img src="images/65-accreditation-new-invitation.png" alt="New invitation" width="760">

*Figure 99. New invitation*

**New invitation** created a fresh code for an organisation that has not registered yet. The previous code no longer works.

Hand the new code to the organisation; it is shown only now.

<img src="images/66-accreditation-registered.png" alt="Registered" width="760">

*Figure 100. Registered*

The organisation registered with its invitation, so the row shows *registered*, its account and when it registered. Its accreditation for EBSI has now been issued.

Use the row's buttons to manage it: **Accreditation** (TIs only), **Schemas**, **EBSI** and **Revoke**.

<img src="images/67-accreditation-edit-schemas.png" alt="Allowed certificate types" width="760">

*Figure 101. Allowed certificate types*

**Schemas** on a row lets you change which certificate schemas the organisation may issue (for a TI) or give out (for a TAO). A schema taken from a TAO is taken from its TIs too.

Tick or untick the schemas and click **Save the schemas**.

<img src="images/68-accreditation-ebsi.png" alt="EBSI status" width="760">

*Figure 102. EBSI status*

**EBSI** on a row shows whether the organisation has added the console's keys to its DID document and stored its accreditation in the Trusted Issuers Registry. Here everything is done and the badge reads *accredited in EBSI*.

If steps are missing, send the organisation the accreditation with **Download the accreditation (.jwt)** or **Copy**, then click **Check in EBSI** after it has acted.

<img src="images/69-accreditation-end-date.png" alt="End date" width="760">

*Figure 103. End date*

**Accreditation** on a TI's row lets the TAO change when that TI's accreditation ends. You can extend it, shorten it or, after it has ended, renew it.

Choose the new date and click **Save date**. **End now** ends the accreditation today.

<img src="images/70-accreditation-end-confirm.png" alt="End now: confirmation" width="760">

*Figure 104. End now: confirmation*

**End now** asks for confirmation. The organisation will immediately lose the ability to issue new certificates; certificates it already issued are no longer accepted by verifiers (*untrusted issuer*) until the accreditation is renewed, and its open reinstatements and rule changes end when it is renewed. Suspensions and revocations go on.

Click **End accreditation** to confirm, or **Cancel**. You can renew the accreditation later with a new date.

<img src="images/71-accreditation-ending-soon.png" alt="Ending soon" width="760">

*Figure 105. Ending soon*

The TI's accreditation ends in 30 days or less, so its row shows *accreditation ends in … days*. The TI sees a similar warning in **Issuance**.

Extend the accreditation with **Accreditation** → **Save date** if the TI should keep issuing.

<img src="images/72-accreditation-ended.png" alt="Ended" width="760">

*Figure 106. Ended*

The TI's accreditation has ended, so its row shows *accreditation ended*. It issues no new certificates, and verifiers report the certificates it issued as *untrusted issuer* until the accreditation is renewed. Its rules, keys and cosigners cannot change while it is ended.

To restore it, set a new date with **Accreditation** → **Save date**.

<img src="images/73-accreditation-revoke-form.png" alt="Revoke accreditation" width="760">

*Figure 107. Revoke accreditation*

**Revoke** on a row opens a form to withdraw the organisation's accreditation for good. Its accounts can no longer sign in, and every certificate it issued is suspended at once and proposed for revocation. Revoking a TAO also affects every TI it selected.

Choose a **Reason**, optionally add a note, and tick that you understand the revocation cannot be undone.

> **Note:** Revocation of an accreditation cannot be undone; the organisation can only be selected anew. To stop a TI temporarily, end its accreditation instead.

<img src="images/75-accreditation-revoke-ready.png" alt="Ready to revoke" width="760">

*Figure 108. Ready to revoke*

The reason is chosen and the confirmation is ticked, so **Revoke accreditation** is enabled.

Click **Revoke accreditation** to revoke, or **Cancel** to stop.

<img src="images/76-accreditation-revoked.png" alt="Revoked" width="760">

*Figure 109. Revoked*

The accreditation is revoked. The message gives the number of certificates suspended and proposed for revocation, and the row shows *accreditation revoked*.

A second status manager approves the revocations in **Lifecycle**; they then also need the on-chain quorum in **Governance**.

<img src="images/122-revoked-organisation-sign-in.png" alt="Revoked organisation: sign-in refused" width="760">

*Figure 110. Revoked organisation: sign-in refused*

An account of an organisation whose accreditation was revoked can no longer sign in. The console shows *The accreditation of … was revoked on …* instead of opening.

There is nothing the organisation can do in the console. It can only be selected anew by the RootTAO or a TAO.

*How to get there:* try to sign in with an account of a revoked organisation.


### Cosigners of a TI

<img src="images/157-accreditation-cosigners.png" alt="Cosigners" width="760">

*Figure 111. Cosigners*

**Cosigners** on a registered TI row opens a list of the DIDs that sign and veto the TI's decisions in their role (C to H). They do not open decisions. Role C always belongs to the supervisory authority, whose DID is shown in the text above the list.

Use **Add a cosigner** and **Remove** to edit the list, choose each cosigner's role, then click **Change cosigners**. The button stays disabled while the list is unchanged, while the TI is not accredited on the contract, or when the supervisory authority is not listed first (**Put the supervisory authority first** fixes that).

*How to get there:* sign in as a TAO → **Accreditation** → **Cosigners** on the TI's row.

<img src="images/158-accreditation-cosigners-confirm.png" alt="Change the TI's cosigners" width="760">

*Figure 112. Change the TI's cosigners*

Changing cosigners ends the TI's open proposals and rule changes, because their signatures were counted under the old list. The dialog lists them. Click **Change and end the proposals** to go on or **Cancel** to keep the list as it is. If the list of ended proposals changed in the meantime, the console asks you to check it and confirm again.

<img src="images/159-accreditation-cosigners-refused.png" alt="Cosigners refused" width="760">

*Figure 113. Cosigners refused*

The console refuses a list that breaks the contract's rules, here *The cosigners alone would reach the quorum. The policy's threshold must be higher than the number of their roles.* Other refusals: a cosigner that also holds a signer role or shares a signer key with the TI, or a list that leaves out the supervisory authority.

> **Note:** A TAO that is not accredited, or a TI that the contract no longer counts as accredited, cannot change cosigners.

## Audit

This section is for auditors (`plr_auditor`). **Audit** shows the tamper-evident audit log and lets you check individual certificate decisions. Disclosing protected data asks for confirmation first, and each disclosure is itself written to the log.

<img src="images/93-audit-log.png" alt="Audit log" width="760">

*Figure 114. Audit log*

The **Audit log** lists every recorded event with its time, who caused it and details. Entries cannot be edited or deleted and are chained by hashes; the banner at the top says whether the chain is intact.

Scroll through the log, or enter a certificate ID and click **Filter**.

*How to get there:* side menu → **Audit**.

<img src="images/94-audit-log-filtered.png" alt="Filter by certificate" width="760">

*Figure 115. Filter by certificate*

The log now shows only the entries about one certificate, from issuance and collection to any status changes.

Enter the certificate ID in the form `urn:uuid:…` and click **Filter**. Clear the field and click **Filter** to show all entries again.

<img src="images/94b-audit-filter-name-no-result.png" alt="The filter takes certificate IDs only" width="760">

*Figure 116. The filter takes certificate IDs only*

You entered a user name, and the log shows no entries. The filter matches only certificate IDs, even though its hint also mentions case numbers; user names and case numbers find nothing.

Enter the certificate ID (`urn:uuid:…`). You can find it in the **Detail** column of the certificate's entries.

<img src="images/134m-audit-tampered.png" alt="Tampering detected" width="760">

*Figure 117. Tampering detected*

The hash chain is broken, so a red banner says *Audit log tampering:* and lists the altered entries and the places where entries were deleted. This means someone changed the log directly in the database.

Report it to your security officer at once and do not rely on the affected entries.

*How to get there:* side menu → **Audit**, after the log has been altered.

<img src="images/95-audit-anchored-decisions.png" alt="Anchored decisions" width="760">

*Figure 118. Anchored decisions*

**Certificate audit** shows the certificate's decisions that are anchored in the EBSI Timestamp API, and whether each record matches the anchored digest. *pending* means the decision is not timestamped yet, so both checks show *no* for now.

Enter the certificate's ID in **credential_id** and click **Anchored decisions**. Check again later for *pending* decisions.

*How to get there:* side menu → **Audit** → **Certificate audit**.

<img src="images/96-audit-disclose-confirm.png" alt="Disclose the licence identifier?" width="760">

*Figure 119. Disclose the licence identifier?*

**Get the licence identifier** asks for confirmation, because whoever knows the issuer's DID and the identifier can link on-chain proposals to this certificate. The disclosure is recorded in the audit log.

Click **Disclose** to continue, or cancel.

<img src="images/97-audit-record-key.png" alt="Record key" width="760">

*Figure 120. Record key*

The console shows the issuer's DID, the certificate number, the certificate ID and the record key. The registry derives this key from the issuer's DID and the certificate ID, not the human-readable certificate number. The same key appears on every on-chain proposal about this certificate.

To check a proposal, enter its number and click **Verify in the contract**.

<img src="images/98-audit-key-verified.png" alt="Proposal belongs to the certificate" width="760">

*Figure 121. Proposal belongs to the certificate*

The contract confirmed that the proposal concerns this certificate: *Match — the on-chain proposal belongs to this certificate.* If it concerned another record, the console would say *Mismatch*.

Note the result in your audit records.

<img src="images/99-audit-key-unknown-proposal.png" alt="Unknown proposal" width="760">

*Figure 122. Unknown proposal*

The contract has no proposal with the number you entered, so the console shows *execution reverted: UnknownProposal()*.

Check the proposal number in **Governance** → **On-chain proposals** and enter it again.

<img src="images/100-audit-reason-confirm.png" alt="Disclose a reason?" width="760">

*Figure 123. Disclose a reason?*

**Proposal reason** reveals why a status change was proposed. Clicking **Verify the reason** asks for confirmation, because it shows the reason category, the internal note and the cryptographic salt.

Enter the proposal number, click **Verify the reason**, then **Disclose** to continue.

<img src="images/101-audit-reason-result.png" alt="Reason confirmed" width="760">

*Figure 124. Reason confirmed*

The console shows the reason, the note and the salt, and the contract recomputed the commitment from them: *Match — the on-chain proposal was opened with exactly this reason.* The disclosure is logged without the note or the salt.

If the console says *Mismatch*, the stored reason differs from the one sealed on chain; report it to your security officer.


## Account administration

This section is for administrators. Account administration is at `/admin/` on the console address; the console has no link to it. Here you create accounts, assign them to groups (roles) and manage groups. On the edit pages, the save button is on the left and a red delete button on the right.

<img src="images/103-admin-no-permission.png" alt="No permission" width="760">

*Figure 125. No permission*

You are signed in, but your account may not manage accounts or groups, so the page shows *You do not have permission to manage accounts or groups.*

Ask an administrator for **Administration access** and the account or group permissions you need. **Back to the console** returns to the console.

*How to get there:* open `/admin/` with an account that has no administration permissions.

<img src="images/104-admin-home.png" alt="Administration home" width="760">

*Figure 126. Administration home*

The administration home page links to the parts your permissions allow: **Account administration** and **Group administration**. At the top are **Back to the console**, **Change password** and **Sign out**.

Click the part you need. If you are not signed in, `/admin/` asks you to sign in first.

*How to get there:* open `/admin/` with an administrator account.

<img src="images/105-admin-accounts.png" alt="Accounts" width="760">

*Figure 127. Accounts*

**Account administration** lists all accounts with their user name, e-mail and whether the account is active. **Account count** gives the total.

Type part of a name into **Search accounts** and click **Search** next to the field. Click a user name to edit the account, or **New account** to create one.

<img src="images/106-admin-accounts-no-result.png" alt="Search with no result" width="760">

*Figure 128. Search with no result*

No account matches your search text, so the list is empty and **Account count** is 0.

Check the spelling, or clear the field and click **Search** to see all accounts.

<img src="images/107-admin-account-new.png" alt="New account" width="760">

*Figure 129. New account*

The **New account** form creates a console account. Groups give the account its registry roles; **Administration access** lets it open `/admin/`, and **Superuser** gives every permission.

Enter **User**, **Email**, first and last name, a password of 15–128 characters twice, tick the **Groups** and **Direct permissions** the person needs, and click **Save account**.

<img src="images/108-admin-account-password-mismatch.png" alt="Passwords differ" width="760">

*Figure 130. Passwords differ*

The two password fields do not match, so the account was not saved.

Type the same password into **New password** and **Confirm the new password**, then click **Save account** again.

<img src="images/109-admin-account-weak-password.png" alt="Weak password" width="760">

*Figure 131. Weak password*

The password is too short, too easy to guess or too similar to the account details, so the console shows *Use a strong password distinct from the account details.* and does not save the account.

Choose a longer password that does not contain the user name, e-mail or names, and click **Save account** again.

<img src="images/110-admin-account-saved.png" alt="Account saved" width="760">

*Figure 132. Account saved*

The account is saved and the console shows *The account was saved.* The form stays open for further changes and now offers **Delete account** on the right.

Give the person their user name and password by a secure channel. **Account list** returns to the list.

<img src="images/111b-admin-account-edit.png" alt="Edit an account" width="760">

*Figure 133. Edit an account*

The edit form shows the account's details, groups and permissions, with the date it joined and its last sign-in at the bottom.

Change what you need and click **Save account**. Leave **New password** empty to keep the existing password; clear **Active account** to stop the account from signing in without deleting it.

*How to get there:* **Account administration** → click a user name.

<img src="images/112-admin-account-delete-confirm.png" alt="Delete: confirmation" width="760">

*Figure 134. Delete: confirmation*

**Delete account** asks *Delete this account?* and replaces the button with **Cancel** and a red **Confirm deletion**.

Click **Confirm deletion** to delete, or **Cancel**. An account with recorded activity cannot be deleted; clear **Active account** instead. The last active administrator cannot be removed.

> **Note:** Deletion is permanent and cannot be undone.

<img src="images/114-admin-groups.png" alt="Groups" width="760">

*Figure 135. Groups*

**Group administration** lists the groups. The `plr_…` groups give the registry roles described in *Roles and the side menu*; other groups can bundle administration permissions.

Search with **Search groups** and **Search**, click a group name to edit it, or click **New group**.

*How to get there:* `/admin/` → **Group administration**, or **Groups** on the account pages.

<img src="images/115-admin-group-new.png" alt="New group" width="760">

*Figure 136. New group*

The **New group** form creates a group with a set of permissions. Accounts added to the group receive these permissions.

Enter the **Group name**, tick the **Permissions** and click **Save group**.

<img src="images/116-admin-group-saved.png" alt="Group saved" width="760">

*Figure 137. Group saved*

The group is saved and the form stays open. It now offers **Delete group** on the right.

Add accounts to the group on each account's edit form. **Group list** returns to the list.

<img src="images/117-admin-group-delete-confirm.png" alt="Delete a group" width="760">

*Figure 138. Delete a group*

**Delete group** asks *Delete this group?* and replaces the button with **Cancel** and a red **Confirm deletion**. Accounts in the group lose the permissions it gave them.

Click **Confirm deletion** to delete, or **Cancel**.

> **Note:** Deletion is permanent and cannot be undone.

<img src="images/118-admin-change-password.png" alt="Change your password" width="760">

*Figure 139. Change your password*

On this page an account with **Administration access** changes its own password. You must know the current password.

Enter the **Current password**, the **New password** (15–128 characters) twice, and click **Change password**. You are then signed out and sign in with the new password.

*How to get there:* `/admin/` → **Change password**.

<img src="images/119-admin-change-password-mismatch.png" alt="Passwords differ" width="760">

*Figure 140. Passwords differ*

The new password and its confirmation do not match, so the console shows *The passwords do not match.* and keeps your current password.

Type the same new password into both fields and click **Change password** again.
