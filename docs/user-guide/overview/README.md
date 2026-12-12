# How Atest works

**System overview and shared concepts**

Atest connects the organisations that issue professional certificates, the people who hold them and the people who need to check them. An organisation issues a signed digital credential. Its holder keeps it in the mobile wallet and approves the information shared with a verifier. The verifier checks the credential against the issuer's authority, its validity period and its current registry status.

This guide explains how those parts work together. It is for holders, issuing organisations, verifiers, administrators and people evaluating the product. Read it before the screen-by-screen instructions in the **Atest mobile wallet user manual** or **Atest back-office console user manual**.

The web console usually says *certificate*; the mobile app says *license*. Both refer to the professional credential. This guide uses *certificate* for the shared concept. Example names and situations are fictional.

**Contents**

1. [The system and its applications](#the-system-and-its-applications)
2. [People, roles and trust](#people-roles-and-trust)
3. [Accreditation and issuer authority](#accreditation-and-issuer-authority)
4. [From issuance to the holder's wallet](#from-issuance-to-the-holders-wallet)
5. [Presenting and verifying a certificate](#presenting-and-verifying-a-certificate)
6. [Certificate status and governance](#certificate-status-and-governance)
7. [Data, privacy and audit](#data-privacy-and-audit)
8. [Recovering access](#recovering-access)
9. [Common situations and limits](#common-situations-and-limits)
10. [Getting ready and finding help](#getting-ready-and-finding-help)

## The system and its applications

### Two applications with different responsibilities

The **Back Office** is the web console used by organisation staff and registry authorities. Depending on their roles, users issue certificates, manage their status, verify presentations, inspect certificate types, accredit organisations and review governance or audit records.

The **Holder Wallet** is the mobile app. A holder creates a local wallet, receives certificates and decides when to present them. A holder does not need a Back Office operator account. The mobile app also allows verification without creating a holder wallet.

An accredited issuing organisation can use a separate **organisation profile** in the mobile app to issue and verify certificates, with its own activity history. This profile uses its Back Office account and its own local PIN. Only the personal holder wallet receives and presents certificates; authority administration remains in the web console.

### The complete certificate journey

| Stage | Main actor | What happens |
| --- | --- | --- |
| Prepare | Registry authorities | Authorise the issuer and the certificate types it may issue. |
| Offer | Issuer | Check the holder's information and create a private collection offer. |
| Collect | Holder | Redeem the offer and receive the signed certificate into the wallet. |
| Present | Holder | Review a request and approve the information to disclose. |
| Verify | Verifier | Check the presentation, issuer, validity and current registry standing. |
| Maintain | Authorised organisation staff | Suspend, reinstate or revoke the certificate when required. |

The offer, certificate and presentation are different things. An **offer** lets the intended holder collect a certificate. The **certificate** is the signed information stored in the wallet. A **presentation** supplies evidence from that certificate in response to a verification request.

### What makes the information trustworthy

A digital signature protects the issuer's signed information. The certificate is bound to the collecting wallet, and verification checks proof of that binding. A schema defines its certificate type and data structure. Accreditation establishes whether its issuer is authorised. The certificate registry supplies its recorded standing and information used to check that the presented credential matches the registered one.

These checks complement one another. A certificate may have a correct signature but be expired, suspended or issued outside the organisation's authority. A picture or exported PDF can help someone read its contents; current validity is established through the verification flow.

## People, roles and trust

### Who does what

| Participant | Responsibility |
| --- | --- |
| Holder | Receives a certificate, protects the wallet and approves presentations. |
| Issuer | Checks certificate data and creates offers for holders. |
| Verifier | Requests evidence and interprets the verification result. |
| Status manager | Proposes or independently approves certificate status changes. |
| Supervisory authority | Requests suspension or revocation from the TI and signs or vetoes ledger decisions in its governance role. |
| Governance signer or cosigner | Signs or vetoes decisions in an assigned role; this authority is separate from staff account permissions. |
| Organisation administrator | Maintains staff accounts, groups and permissions. |
| Auditor | Reviews the registry's audit trail and relevant certificate information. |

An operator can have several roles. Being an account administrator does not automatically make that person an issuer or an authorised governance signer. Account permissions control the pages and operations available; a governance decision also needs the required contract signers.

### Accounts and PINs

| Access or secret | What it is for |
| --- | --- |
| Back Office username and password | Access to the organisation's permitted web functions and mobile organisation sign-in. |
| Holder wallet PIN | Local access to the personal wallet and confirmation of protected actions. |
| Organisation profile PIN | Local access to the separate mobile organisation profile. |
| Offer PIN | Collection of a particular certificate offer. It is supplied by the issuer. |
| Recovery phrase | Recreating the holder wallet identity and deriving access to its encrypted backup. |

Changing a holder PIN does not change the organisation password or an offer PIN. The personal holder profile and mobile organisation profile remain separate, even when both are installed on the same phone.

### Sessions and background locking

The web console's session lasts 15 minutes from sign-in, including while the user is working. Sign in again after it expires; unsent form entries may be lost. This timeout is separate from the mobile wallet PIN.

Moving the mobile app to the background clears the session PIN and locks protected wallet access. Unlocking again does not create a new identity or change any certificate's status.

## Accreditation and issuer authority

### The accreditation chain

Atest uses three levels of organisational trust:

1. The **RootTAO**, or Root Trusted Accreditation Organisation, selects TAOs and grants the certificate schemas they may delegate.
2. A **TAO**, or Trusted Accreditation Organisation, selects and accredits issuing organisations and assigns the schemas they may use.
3. A **TI**, or Trusted Issuer, issues certificates within that accreditation and schema scope.

A **schema** describes a certificate type and its attributes. It determines the issuance form and how the verifier checks the presented data. A **DID**, or decentralised identifier, identifies an organisation or cryptographic identity. An organisation's registered DID and public keys let the system check who signed its information.

### Registration is one step in becoming an issuer

The accrediting authority selects the organisation and provides a private invitation. The organisation registers its account using that invitation. For normal EBSI onboarding, the organisation uses its own wallet to register its DID, publish the required public keys and store the issued accreditation in EBSI. The console can then check those records.

The organisation needs the relevant account role, authorised schemas and completed issuer setup before it can issue. A registered account or an invitation alone does not establish readiness. The **EBSI** view in **Accreditation** shows incomplete steps; a local development installation may complete publication automatically.

| Trust service | What the system checks there |
| --- | --- |
| DID Registry | The organisation's identity and public keys used to verify signatures. |
| Trusted Issuers Registry | Accreditation and the chain leading to a configured trusted root. |
| Trusted Schemas Registry | Published certificate structures and their versions. |

### Ending accreditation and revoking it have different effects

Ending or allowing the TI's issuance accreditation to expire stops it issuing new certificates. That action does not itself revoke certificates already issued, but verifiers stop trusting them (the result is *untrusted issuer*) while the accreditation is ended, and the TI can no longer reinstate certificates or change its rules, keys and cosigners. The TAO can renew the TI's issuance accreditation by setting a new end date.

Revoking an organisation's accreditation withdraws its authority and blocks its accounts. Atest initiates protective suspension and revocation cases for its affected certificates. Revoking a TAO also affects its TIs. Verification checks issuer and ancestor revocation independently of completion of each certificate's ledger update, so a pending update must not be read as continuing trust.

Accreditation revocation cannot be undone in place. The authority must select the organisation anew if it is to participate again; this does not reinstate previously revoked certificates.

## From issuance to the holder's wallet

### Before an offer can be created

The issuing TI needs suitable accreditation and an assigned certificate schema. The operator needs issuance permission. The issuer checks the intended holder and the accuracy of the information before creating an offer. Atest validates the entered fields against the selected certificate type.

For example, a certification body prepares a professional qualification for a holder named Alex. Its operator selects an authorised type, enters the internal holder reference and required certificate information, and supplies a validity end date where appropriate.

The **Cybersecurity Manager Licence**, in its second schema version, records the holder's name, licence number, certification body, knowledge standard, certification scheme and date of issue. Its **Role** and **ECSF role profile** are fixed by the schema. Optional training details require a training name. The examination and training end dates cannot be after the date of issue, and training cannot end before it starts. The internal holder reference is a separate file or case reference, not the holder's name.

For this licence, validity starts on the recorded date of issue, even if the holder collects it later. Collection does not restart its validity period. For recertification, a new certificate can identify the earlier one through **Previous licence number**; it does not rewrite the earlier certificate.

### Creating and delivering the offer

Atest creates a one-time offer, displayed as a QR code or link. By default it expires after one hour and requires a separate six-digit offer PIN; deployment settings can change that policy. The issuer delivers the offer and PIN privately, preferably through separate agreed channels.

At this point the record is **uncollected**. Preparing the offer does not mean that a certificate is already in the holder's wallet. Offers expire and become unusable after collection or replacement.

The holder needs a personal wallet before collecting. The holder scans or opens the offer, supplies its PIN when requested and requests the certificate. The wallet proves possession of its binding key, receives the signed credential and stores it on the device. The Back Office submits the collected certificate record to the registry, including its validity information and a hash used to check the credential.

### Collection is complete, verification comes later

Alex can now see the certificate under **Licenses** in the mobile app. Alex should review its issuer, data and validity information. If signed information is wrong, the issuing organisation must arrange a corrected certificate; the holder cannot edit the issuer's signed fields.

The certificate's appearance in the wallet is distinct from a verifier's successful check. Verification also needs the corresponding registry record and trust information to be available.

### Replacing an unused offer

If Alex loses the offer or it expires before collection, an authorised issuer can create a **New offer** for the eligible uncollected certificate. This invalidates the old offer and PIN. It does not create a second certificate or extend a certificate's validity period.

Five incorrect offer-PIN attempts lock the offer. Ask the issuer for a replacement rather than continuing to guess. A consumed offer cannot collect the credential again; recovering a collected wallet uses the recovery process. Correcting signed data or granting a new validity period requires a newly issued certificate.

> **Note:** Treat the offer QR code, link and PIN as private collection data. A certificate offer is different from the QR code used to request or present evidence.

## Presenting and verifying a certificate

### Two ways to begin

A verifier can create a request in the web console and show its QR code to the holder. The holder scans it in the wallet. Alternatively, the holder selects **Present to a verifier** and shows a temporary QR code; a verifier scans it to connect and request evidence. The mobile app also supports verification between phones.

In each case, the holder reviews the requested certificate and fields. Required fields must be included to satisfy that request; optional fields can be chosen by the holder. The holder can confirm with the wallet PIN or decline the request. If the required information is unsuitable to share, declining is the available choice.

### What the verifier checks

Continuing the example, Alex presents the qualification to an employer. The verifier checks the issuer's signature, the disclosed information and its schema, the holder's proof, the certificate's validity period, the issuer's accreditation and the certificate registry record. The presentation is checked against the verification request so that earlier evidence cannot simply be replayed as a fresh response.

A result records the checks at that time. A later check can have a different result after suspension, revocation or expiry; the earlier result remains a historical record. A credential-only check does not prove who presents it: use the presentation flow when holder proof is needed. The verifier assesses whether the evidence meets the purpose of the interaction.

### Reading the result

| Result | Meaning and next step |
| --- | --- |
| **VALID** | The verification conditions passed. Assess the evidence for the intended purpose. |
| **SUSPENDED** | Temporarily unusable. The holder should contact the issuer. |
| **REVOKED** | Permanently withdrawn. The holder needs the issuer's guidance on new evidence. |
| **EXPIRED** / **NOT_YET_VALID** | Outside the certificate's validity period. |
| **UNTRUSTED_ISSUER** | The required issuer trust or accreditation could not be established. |
| **INVALID_SIGNATURE** | The signature or the issuer key check failed. |
| **STATUS_UNAVAILABLE** | Current registry standing could not be read. Restore access and check again. |
| **INDETERMINATE** | The check could not be completed. Resolve the reported cause before retrying. |

**STATUS_UNAVAILABLE** and **INDETERMINATE** do not establish validity. A network failure is a reason to resolve the connection and repeat the check, not to interpret the certificate as valid.

### Presentations and history

The wallet records presentations and other operations so that the holder can review activity. **Revoke** in the presentation list withdraws the verifier's access to the disclosed attributes: the verification service deletes those values and the verifier is told. The verification result and its evidence remain, and the underlying certificate is unchanged. Copies the recipient already made cannot be taken back.

Withdrawal succeeds only when the verifier accepts it. If the service cannot be reached, the presentation stays selected so the holder can retry. A verifier that does not support withdrawal is identified before presentation. If several certificates were sent in one response, withdrawing one withdraws the disclosed data from that whole response. Certificate status changes follow the registry's lifecycle process.

## Certificate status and governance

### Collection, standing and time

Collection, registry standing and the validity period describe different aspects of a certificate. An offer can remain uncollected. A collected certificate can be active, suspended or revoked. Its signed dates independently determine whether it is expired or not yet valid.

| Situation | Meaning | What can happen next |
| --- | --- | --- |
| Uncollected | The holder has not redeemed the offer. | Collect an eligible offer or ask the issuer for a replacement. |
| Active | Registry standing allows use. | Verification must still pass the other checks. |
| Suspended | Use has been temporarily stopped. | An authorised decision may reinstate it or revoke it. |
| Revoked | The certificate has been permanently withdrawn. | It cannot be reinstated. A new certificate may be needed. |
| Expired | The validity end date has passed. | A new validity period requires a newly issued certificate. |

### Why a proposal is not an executed change

Ordinary suspension, revocation and reinstatement use the **four-eyes principle**: one status manager proposes and a different status manager approves. For a collected certificate, ledger governance also requires signer approval and contract execution. Staff approval and contract signing are separate checks.

The pilot's default policy requires two distinct signer roles. Roles A and B are the TI's signer roles; role C is a supervisory signer using an external blockchain wallet, separate from the holder's mobile wallet. Further cosigners, assigned by the TAO, sign and veto in their role but do not open decisions. Several keys in the same role still count as one role. Cosigners cannot meet a quorum alone.

Permanent revocation has a 24-hour time lock after quorum, and a rule change waits at least as long. Rules can be changed, so check the current **Governance** view. An authorised veto closes a pending proposal without executing it.

Check execution and effective status before assuming a change has taken effect. Before collection, status changes act on the local record because no collected certificate is on the ledger yet. They do not cancel an offer the holder already has: if the holder collects it, the certificate's ledger record starts suspended, even after a revocation, and the revocation then goes through the quorum and time lock like any other. A new offer can be created only for an active certificate.

Emergency suspension is a separate protective route for the issuing TI's own organisation account, when it has the status manager role, for its TAO and for the RootTAO. Other staff accounts of the TI do not have it, even as status managers. A request may still await ledger delivery; an unknown or unavailable status is not valid evidence.

### From a supervisory request to an executed decision

The supervisory authority uses the RootTAO account to ask the TI to suspend or revoke a certificate. A request is not a status change. The TI's status manager opens a case using the request's reason, or declines it with an explanation. Governance alerts tell the relevant organisations about the request and its answer.

An opened case still needs a different status manager's approval, the contract's required signer roles, any time lock and execution. The supervisory authority signs or vetoes through its external signer wallet; it does not open the ledger decision itself. Follow the case's progress and effective certificate status even after the request has been answered.

### Why an approved decision can need attention again

A signature can stop counting after a key or role change. If a new signature restores quorum, the time lock starts again. Proposals also have deadlines; use the current state and execution time shown in **Governance**, since approval alone does not guarantee execution.

Changing a TI's cosigners ends its open status proposals and rule changes, including approved revocations. The TAO must review that consequence before confirming. Restoring an ended accreditation ends open reinstatements and rule changes; suspension and revocation proposals continue. Reassess the certificate's effective status and open a fresh case where required.

### Reinstatement and new certificates

**Reinstatement** returns a suspended certificate to active standing. It cannot extend validity dates or reactivate a revoked certificate. Revocation of its issuer or an ancestor, or an ended accreditation of its issuer, also prevents reinstatement.

**Correction or renewal** requires a new certificate when the signed data or validity period must change. The holder collects the new certificate through a new offer. The issuing organisation determines whether the previous certificate also needs revocation.

## Data, privacy and audit

### Where information is kept

| Place | Its purpose |
| --- | --- |
| Holder's device | Holds wallet keys, received credentials, presentations and local activity history. |
| Back Office | Maintains issuance and organisation records, accounts and operational audit information. |
| Encrypted wallet backup | Stores encrypted wallet content for recovery when a compatible backup is available. |
| Certificate registry and trust services | Provide status, credential record checks, schemas and issuer trust information. |

### What reaches the ledger

The certificate registry keeps a record key derived from the issuer and certificate identifier, the signed credential's hash, validity dates and standing. It does not store the holder's name, certificate number or the full credential. Governance records decisions and reason commitments rather than publishing the private reason note.

A hash is a fingerprint used to compare information without placing the full contents on the ledger. People who know a certificate's issuer and identifier can link its registry and governance records. Keep identifiers and private audit disclosures under the appropriate access controls.

### Identity and selective disclosure

The holder's main wallet DID stays on the device. The wallet derives a separate binding identity for each issuer, so the credential proves possession of an issuer-specific key rather than disclosing that main DID. This does not hide personal information that the holder chooses or is required to present.

The wallet encrypts its backup before uploading it. The service stores encrypted content and backup authentication information; the recovery phrase and backup decryption key remain with the holder.

For server-mediated verification, disclosed attributes have a configurable retention period. After it ends, the result no longer exposes those values and the encrypted values are purged; verification evidence can remain. This is separate from the wallet's history and does not erase copies a recipient has already made.

### Audit provides evidence of decisions

The Back Office audit journal links entries with hashes so that alteration or deletion can be detected. Authorised auditors can inspect events, check whether a proposal belongs to a certificate and verify a disclosed reason against its recorded commitment. Access to protected audit information is itself logged.

Decision digests are submitted for timestamp anchoring. A pending anchor or an unavailable proof is not confirmed evidence of anchoring. This audit evidence is separate from the certificate's current registry standing and the holder's local presentation history. Report a hash-chain or reason mismatch to the environment's security contact.

## Recovering access

### Recovery has two parts

Restoring the **identity** recreates the holder's keys from the 12-word recovery phrase. Restoring the **contents** retrieves credentials and history from a usable encrypted backup. The phrase alone cannot reconstruct a certificate that was never successfully backed up.

If Alex changes phones, Alex enters the phrase and chooses a new local PIN. When the backup exists and can be retrieved, the wallet restores its saved contents. If no backup exists, the identity can be restored with an empty certificate list; Alex may need the issuer to issue new evidence.

The app fetches the backup before replacing the current wallet. If that service cannot be reached, restoration stops before that replacement. When replacement does proceed, content belonging only to the wallet being replaced may be lost. Read the replacement confirmation carefully.

If both the installed wallet and its recovery phrase are lost, support cannot recreate that identity. Recovery of an **organisation account** uses the Back Office password-recovery process, where enabled, or an organisation administrator. The holder phrase does not restore that account or its independent organisation profile.

### Protecting access and shared data

Keep the recovery phrase offline and separate from the phone. Never send it to support, an issuer or a verifier. Protect the device and local PINs, and use an individual Back Office account with the permissions needed for your work.

Before presenting, check the requester and requested information. Share optional fields only when appropriate to the purpose. Treat private QR codes, invitation codes and offer PINs as access data, and use demonstration values in screenshots or training materials.

> **Note:** Deleting a wallet record or revoking access to a presentation is separate from a registry status change. Recovery also preserves the certificate's existing status: a restored copy of a revoked certificate remains revoked.

## Common situations and limits

### Why is a certificate type missing from the issuance form?

The **Schemas** page is read-only. It displays types and versions taken from the Trusted Schemas Registry; operators do not create or edit certificate structures there. The installation's configured types and the grants given to both the TAO and TI determine what an issuer can select. Ask the accrediting authority to check those grants if an expected type is missing.

A retired schema cannot be used for new issuance. Previously issued certificates still refer to their published schema and must pass the normal verification checks; retiring a type does not itself revoke those certificates or rewrite their signed data.

### Why did a verification QR code stop working?

Verification requests and the holder's temporary exchange invitations expire. An old screenshot is not a permanent way to connect to the wallet. Create a new request or reopen **Present to a verifier**, then scan the new code and answer the current request. A declined or expired interaction is different from a completed verification that found the certificate invalid.

### Why is status unavailable just after collection?

Collection saves the certificate in the wallet; registration of its ledger record happens afterwards. Until that record is readable, the verifier may report **STATUS_UNAVAILABLE**. Check service access and retry later. Ask the issuer to investigate a persistent failure rather than assuming the certificate is valid or issuing a duplicate solely because registration is pending.

The list stored on a phone is also separate from a current verification. Refreshing licenses reads status again; a connection failure does not turn a certificate into a revoked one and does not establish that it is valid.

### Does a visible certificate mean its backup is complete?

The wallet schedules encrypted uploads after changes and after sign-in. An upload can fail if the phone is locked or the backup service is unavailable; later changes or sign-in trigger another attempt. Seeing a certificate on the phone does not prove that the latest contents reached the backup. Data that was never uploaded will not return through restoration.

### What does deleting an account in the mobile app remove?

**Delete account** removes the active profile from that device. Removing an organisation profile deletes its local PIN and history while keeping its Back Office account and the personal holder wallet. Deleting the personal wallet does not revoke its certificates or remove its server backup. Restoring its saved contents still requires the recovery phrase and a usable backup.

## Getting ready and finding help

### Before using Atest

Obtain the correct console address, approved mobile installation and support contact from the organisation operating your environment. Organisation users need the appropriate account or invitation and assigned roles. Holders create their own personal wallet; they do not need an operator account.

The web console and mobile app must use compatible services in the same environment. Use the platform requirements supplied with the approved build; do not assume that a development or simulator build is a public app-store release. Permit camera access for QR scanning. Browser camera use normally needs a secure context such as HTTPS; web verification also supports an uploaded QR image or its decoded contents.

Viewing locally stored data is different from obtaining a current verification result. Issuance, backup, recovery and server-created requests need their respective services. Complete trust and status checks also need access to the configured registries. Phone-to-phone exchange needs the devices to reach one another, typically over the same suitable Wi-Fi network in a local installation.

### Who can help

| Problem | Contact and useful check |
| --- | --- |
| Offer lost, expired or unusable | Ask the issuer to check collection state and whether a new offer is permitted. |
| Incorrect certificate data | Contact the issuer; signed data requires a newly issued certificate to change. |
| Certificate suspended or revoked | Ask the issuer about the decision and the appropriate next step. |
| Console access or missing permissions | Contact the organisation administrator. |
| Recovery or service connection fails | Contact the environment's support team with the error and affected device. |

Include the environment, app version, device or browser, time of the problem, error text and safe steps to reproduce it. Remove sensitive information from screenshots. Never include passwords, PINs, recovery phrases, private QR contents or complete credentials in a support request.

### Continue with the relevant manual

The [Atest mobile wallet user manual](../mobile/README.md) covers onboarding, recovery, receiving and presenting licenses, mobile verification and the organisation profile. Open **atest-mobile-user-manual.pdf** for the illustrated instructions.

The [Atest back-office console user manual](../web/README.md) covers sign-in, issuance, lifecycle decisions, verification, governance, schemas, accreditation, audit and account administration. Open **atest-web-user-manual.pdf** for the illustrated instructions.

Installation and operations instructions are maintained separately in the [local setup guide](../../GUIDE.md), [hosted installation guide](../../PRODUCTION.md) and [wallet build guide](../../WALLET_BUILD.md). Those are for the technical team preparing the environment.
