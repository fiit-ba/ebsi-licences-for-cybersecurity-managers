# Atest mobile wallet: user manual

Atest is the mobile wallet for licenses of professional competence. With it you receive your licenses, keep them on your phone, show them to verifiers and check other people's licenses.

This manual is for license holders, verifiers and certification bodies. The pictures show the English version on an iPhone. Names, numbers and codes in them are examples. The administration of the register is described in the [web console manual](../web/README.md).

For the shared concepts, roles and complete license journey, read [How Atest works](../overview/README.md), also supplied as **atest-system-overview.pdf**.

## Contents

1. [First launch and creating a wallet](#first-launch-and-creating-a-wallet)
2. [Restoring a wallet](#restoring-a-wallet)
3. [Signing in, locking and the menu](#signing-in-locking-and-the-menu)
4. [Receiving a license](#receiving-a-license)
5. [Your licenses](#your-licenses)
6. [Presenting a license to a verifier](#presenting-a-license-to-a-verifier)
7. [Phone to phone](#phone-to-phone)
8. [Presentations and history](#presentations-and-history)
9. [Verifying someone else's license](#verifying-someone-elses-license)
10. [Suspension and revocation](#suspension-and-revocation)
11. [Your identity (DID)](#your-identity-did)
12. [Organisation profile (for certification bodies)](#organisation-profile-for-certification-bodies)

## First launch and creating a wallet

On first launch the app shows a short tour and then asks you to register as a license holder. You choose a PIN, write down your recovery phrase and confirm it. The wallet and its keys are created on your phone.

<img src="images/05-onboarding-language.png" alt="The app starts in Slovak" width="270">

*Figure 1. The app starts in Slovak*

The first screen of the tour is in Slovak, the app's default language. The **SK**/**EN** switch at the top changes the language of the whole app at once.

Tap **EN** to switch to English. **Preskočiť** (*Skip*) jumps straight to registration. Later you can change the language with the switch on the sign-in screen or with **Switch to Slovak** / **Switch to English** in the ⋯ menu.

<img src="images/01-onboarding-1.png" alt="Tour 1: what Atest is" width="270">

*Figure 2. Tour 1: what Atest is*

The first page of the tour introduces Atest as the app that keeps your credentials safe on your phone. Your licenses are stored on the phone itself, not in an online account.

Swipe left to go to the next page, or tap **Skip** to go straight to registration.

<img src="images/02-onboarding-2.png" alt="Tour 2: store or share data" width="270">

*Figure 3. Tour 2: store or share data*

This page explains the two ways you use a QR code. You scan one to store a license issued by a trusted organisation, and you scan one again when an organisation asks to see your data. In the second case you decide what the organisation gets to see.

Swipe left to continue.

<img src="images/03-onboarding-3.png" alt="Tour 3: revoke access" width="270">

*Figure 4. Tour 3: revoke access*

Every license you present to a verifier is recorded on the **Presentations** tab. When you no longer want to share data with an organisation, you revoke its access there; the verification service then deletes the data and the verifier is told. If the verifier cannot be told, the presentation is removed from your phone only (see *Presentations and history*).

Swipe left to continue.

<img src="images/04-onboarding-4.png" alt="Tour 4: verify a license" width="270">

*Figure 5. Tour 4: verify a license*

The last page explains that you can check someone else's license, even without registering. You show a QR code, the holder scans it in their own app, and you see at once whether the license is valid.

Tap **Get started** to open the registration screen.

<img src="images/06-register.png" alt="License holder registration" width="270">

*Figure 6. License holder registration*

This is where you create your personal wallet. The PIN you choose here unlocks the wallet every time you open the app. It must have at least four digits, and the fields accept digits only.

Enter the PIN in **Create an access PIN** and again in **Repeat the PIN**, then tick **I agree to the terms of use**. **Get started** becomes active once the form is complete. From this screen you can also:

- tap **Restore from the security phrase** to bring back a wallet you had before (see *Restoring a wallet*);
- tap **Verify a license** to check someone else's license without registering;
- tap **For organisations** to set up the profile of a certification body (see *Organisation profile*).

<img src="images/07-register-pin-error.png" alt="PIN too short" width="270">

*Figure 7. PIN too short*

The PIN you entered has fewer than four digits, so the app does not create the wallet and shows *The PIN must have 4 characters*. If the two PINs differ, it shows *The PINs do not match* instead.

Enter a PIN of four or more digits in both fields and tap **Get started** again.

<img src="images/08-terms.png" alt="Terms of use" width="270">

*Figure 8. Terms of use*

Tapping the text **I agree to the terms of use** opens the full terms. The operator of your installation supplies the text of the terms; until it does, the page says that they have not been supplied yet.

Read the terms and tap **I agree**. The page closes and the box on the registration screen is ticked. You can read the terms again later with **Terms of use** in the ⋯ menu.

<img src="images/09-register-filled.png" alt="Ready to create the wallet" width="270">

*Figure 9. Ready to create the wallet*

Both PIN fields are filled in and the terms are accepted, so **Get started** is now active.

Tap **Get started**. The app shows *Creating the user...* for a moment and then opens your recovery phrase.

<img src="images/10-recovery-phrase-hidden.png" alt="Recovery phrase, hidden" width="270">

*Figure 10. Recovery phrase, hidden*

The app has generated your 12-word recovery phrase. It stays hidden behind the card so that nobody can read it over your shoulder.

Make sure nobody is watching, then tap **Tap to show the recovery phrase**.

> **Note:** The app cannot show the phrase again later, and it does not allow a screenshot of this screen. Write it down now.

<img src="images/11-recovery-phrase.png" alt="Recovery phrase, shown" width="270">

*Figure 11. Recovery phrase, shown*

These 12 words are the only way to get your wallet back on a new phone, or after you forget your PIN. Anyone who has them can restore your wallet, including your licenses.

Write the words down in this order and keep them somewhere safe and offline; the phrase cannot be shown again after this screen. Press and hold the card to copy the phrase. Then tap **Continue**.

<img src="images/13-confirm-phrase.png" alt="Confirm the phrase" width="270">

*Figure 12. Confirm the phrase*

To prove that you wrote the phrase down correctly, you rebuild it from the shuffled words. The words you tap appear in the field at the top, in the order you tapped them.

Tap the word buttons in the order you wrote the words down. When all 12 are placed, tap **Confirm**. **Clear** empties the field so you can start again.

> **Note:** The wallet is saved only when you confirm the phrase. If you leave registration before that, no wallet is created and you have to start again.

<img src="images/12-confirm-phrase-error.png" alt="Wrong order" width="270">

*Figure 13. Wrong order*

The words you placed do not match your recovery phrase, so the app shows *Incorrect recovery phrase!* and does not continue.

Tap **Clear**, check your written copy and tap the words again in the right order. If you did not write the phrase down, tap **Back** to see it again.

<img src="images/14-derivation-path.png" alt="Derivation path" width="270">

*Figure 14. Derivation path*

Your wallet has been created. The derivation path is a technical value that the app calculates from your recovery phrase. Because the phrase alone is enough to restore the wallet, you do not need to write the path down.

Tap **Continue** to open your wallet, or tap the card first if you want to see the path.

<img src="images/14b-derivation-path-shown.png" alt="Derivation path, shown" width="270">

*Figure 15. Derivation path, shown*

Tapping the card shows the derivation path, a long series of numbers that starts with `m/`. You do not need it for everyday use.

Press and hold the value to copy it, for example if your organisation's support staff ask for it. Never share it with anyone else. Tap **Continue** to open your wallet.

<img src="images/15-licenses-empty.png" alt="Your empty wallet" width="270">

*Figure 16. Your empty wallet*

Registration is complete and you land on the **Licenses** tab, which shows a welcome text until you receive your first license. The tabs at the bottom are **Licenses**, **Verify**, **Presentations** and **History**; the ⋯ button at the top right opens the menu.

To receive a license, tap **Scan** and scan the offer from your certification body (see *Receiving a license*).

<img src="images/15b-no-wallet-warning.png" alt="A link arrives before there is a wallet" width="270">

*Figure 17. A link arrives before there is a wallet*

You opened a license link, for example an offer or a request to present, on a phone that has no wallet yet. The app returns to registration and shows *No wallet has been created yet. Create one first.*

Create your wallet as described above, then open the link again.

## Restoring a wallet

Use this section on a new phone, after reinstalling the app, or if you have forgotten your PIN. You need the 12 words of your recovery phrase and a network connection.

On a phone without a wallet, tap **Restore from the security phrase** on the registration screen. To replace the wallet that is on the phone, tap **Create a new wallet** on the sign-in screen, then **Create new**, then **Restore from the security phrase**.

The app schedules an encrypted backup of your licenses, presentations and history after changes and sign-in. Only contents successfully uploaded to the server can be restored. Restoring downloads this backup before anything on the phone is changed, so if the server cannot be reached, the phone keeps the wallet it had.

<img src="images/16-restore.png" alt="Restore your wallet" width="270">

*Figure 18. Restore your wallet*

Here you enter your recovery phrase and choose a new PIN for this phone. The counter under the field, for example *5 of 12 words*, shows how many words you have typed.

1. Type the 12 words in order, separated by spaces.
2. Enter a new PIN of at least four digits in **New access PIN** and again in **Repeat the PIN**.
3. Tap **Restore wallet**.

*How to get there:* registration screen → **Restore from the security phrase**, or sign-in screen → **Create a new wallet** → **Create new** → **Restore from the security phrase**.

<img src="images/19-restore-error.png" alt="The phrase is not valid" width="270">

*Figure 19. The phrase is not valid*

The app checks the phrase as you type. A word that is not in the word list is named straight away; here every word is valid but the phrase as a whole is not, so the app shows *The phrase is not valid. Check the order and the spelling of the words.*

Compare each word with your written copy, correct the spelling or order, and try again.

<img src="images/17-restore-replace-alert.png" alt="Replace the existing wallet?" width="270">

*Figure 20. Replace the existing wallet?*

The phone already has a wallet, so the app asks *Replace the wallet?* before it continues. The restored wallet takes the place of the current one, including its licenses.

Tap **Replace** to continue, or **Cancel** to keep the current wallet.

> **Note:** Anything in the current wallet that is not in the backup of the restored phrase is lost.

<img src="images/18-restore-done.png" alt="Restored from backup" width="270">

*Figure 21. Restored from backup*

The wallet has been restored and the backup for this phrase was found. Your licenses are back on the **Licenses** tab, and the message says how many came back, for example *The wallet is restored. Licenses from the backup: 1*.

Your presentations and history are restored too. From now on, unlock the wallet with the new PIN you chose.

<img src="images/18b-restore-no-backup.png" alt="Restored without a backup" width="270">

*Figure 22. Restored without a backup*

The wallet's identity has been restored, but the server holds no backup of licenses for this phrase. The app shows *The wallet is restored. No backup of its licenses was found.* and the **Licenses** tab is empty.

This is normal if the wallet never held a license. Otherwise, check that you entered the right phrase, or ask your certification body to issue the license again.

## Signing in, locking and the menu

The wallet locks whenever the app goes to the background, and you unlock it with your PIN. There is no fingerprint or face unlock. The ⋯ menu at the top right of every tab holds the settings and account actions.

<img src="images/20-login.png" alt="Sign in" width="270">

*Figure 23. Sign in*

The **License holder login** screen appears each time you open the app or come back to it after it was in the background. Your wallet stays locked until you enter your PIN.

Enter your PIN in **Access PIN** and tap **Unlock**. If the keyboard covers the button, the first tap only closes the keyboard; tap **Unlock** again. Below the button you can also:

- tap **Sign in as an organisation** to open the organisation profile;
- tap **Verify a license without signing in** to check someone else's license;
- tap **Create a new wallet** to register again or restore from your recovery phrase.

<img src="images/21-login-wrong-pin.png" alt="Wrong PIN" width="270">

*Figure 24. Wrong PIN*

The PIN you entered does not match the one set for this wallet, so the wallet stays locked and the app shows *Incorrect PIN*.

Enter the PIN again and tap **Unlock**. If you have forgotten it, restore the wallet with your recovery phrase and choose a new PIN (see *Restoring a wallet*).

<img src="images/22-login-new-wallet-alert.png" alt="Create a new wallet?" width="270">

*Figure 25. Create a new wallet?*

You tapped **Create a new wallet**, and the app asks you to confirm. A new wallet, whether newly registered or restored, replaces the current one, including its keys and all its licenses.

Tap **Create new** to open the registration screen, or **Cancel** to keep your wallet. The current wallet is replaced only when you finish the new registration or restore; if you leave the registration screen before that, it stays.

<img src="images/23-menu.png" alt="The ⋯ menu" width="270">

*Figure 26. The ⋯ menu*

The ⋯ button at the top right of every tab opens this menu. It closes by itself when the app goes to the background.

The menu offers:

- **Switch to organisation**: open the organisation profile (see *Organisation profile*);
- **Manage DIDs**: show your wallet's identity (see *Your identity (DID)*);
- **Terms of use**: read the terms again;
- **Sign out**: lock the wallet and return to the sign-in screen;
- **Switch to Slovak** (or **Switch to English**): change the language;
- **Delete account**: remove this wallet from the phone.

<img src="images/25-delete-account.png" alt="Delete account" width="270">

*Figure 27. Delete account*

**Delete account** in the ⋯ menu asks you to confirm. Deleting removes the license holder's wallet from this phone: its keys, licenses and history. An organisation profile on the same phone stays.

Tap **Confirm** to delete or **Cancel** to keep the wallet. Afterwards the app opens the organisation profile's sign-in if there is one, and otherwise the start of the tour.

> **Note:** The deletion cannot be undone on the phone. The encrypted backup on the server is not deleted, so you can bring your licenses back later by restoring with your recovery phrase.

## Receiving a license

A certification body (TI) issues your license in the web console or in the organisation profile of this app. It then gives you a **QR code** and, separately, an **offer PIN**. You scan the code with **Scan** on the **Licenses** tab, enter the offer PIN and request the license.

#### What the issuer does (web console)

<img src="images/26-web-login.png" alt="Web: the issuer signs in" width="760">

*Figure 28. Web: the issuer signs in*

This is the sign-in page of the web console, used by the staff of the certification body. Each staff member signs in with their own account so that every action is recorded under their name.

The issuer enters their **User** name and **Password** and clicks **Sign in**. The web console manual describes the console in full.

<img src="images/27-web-issue-form.png" alt="Web: issue form" width="760">

*Figure 29. Web: issue form*

On the **Issuance** page the issuer fills in the details of the license. **Internal holder reference** is a reference into the issuer's own records, never your name. Some fields are filled in from the license type, and fields marked *(optional)* can stay empty.

The issuer checks the details and clicks **Issue licence**. The license is registered, and the console shows the offer for your wallet.

<img src="images/28-web-offer-qr.png" alt="Web: offer QR code and PIN" width="760">

*Figure 30. Web: offer QR code and PIN*

The offer consists of a QR code for your wallet and a **PIN for the holder**. The offer is for this one license, can be redeemed only once and is valid until the time shown. The console shows the PIN only at this moment and does not keep it.

The issuer shows you the QR code to scan and gives you the PIN through another channel, for example in person or by phone. A photo of the QR code alone is therefore not enough to collect the license.

#### What the holder does (phone)

<img src="images/29-scanner.png" alt="Camera permission" width="270">

*Figure 31. Camera permission*

The first time you tap **Scan**, iOS asks whether Atest may use the camera. The explanation in the dialog is currently shown in Slovak, whatever language the app is set to; it says the camera is needed to scan QR codes for receiving and presenting licenses.

Tap **Allow**. The camera opens, and you point it at the QR code until the app reads it.

<img src="images/29b-scanner-no-permission.png" alt="Without camera permission" width="270">

*Figure 32. Without camera permission*

You tapped **Don't Allow**, so the app cannot use the camera and shows *The app needs permission to use the camera* on a black screen. The screen has no back button.

Swipe from the left edge of the screen to go back. Then open the iOS **Settings** app, choose **Atest** and turn on **Camera**, and tap **Scan** again.

<img src="images/31-offer-pin.png" alt="Offer PIN" width="270">

*Figure 33. Offer PIN*

The app has read the offer and now asks for the PIN that came with it. This is the PIN from the certification body, **not** your wallet PIN. If you opened the offer from a link outside the app, you first unlock your wallet with your own PIN.

Enter the PIN in **Offer PIN** and tap **Confirm**. The ✕ at the top closes the dialog without collecting the license.

<img src="images/32-offer-pin-error.png" alt="Wrong offer PIN" width="270">

*Figure 34. Wrong offer PIN*

The issuer did not accept the PIN you entered. The dialog closes and the app shows an error, here *The access token request could not be sent. The offer code or its PIN is not valid.*

Tap **Scan**, scan the same offer again and enter the correct PIN. If the PIN keeps failing, ask the certification body to check it.

> **Note:** After five wrong PINs the offer becomes void, and the app then shows *The offer is void after five wrong PINs. Ask the certification body for a new one.* An offer can also be used only once and stops working at the time shown to the issuer.

<img src="images/33-request-license.png" alt="Request the license" width="270">

*Figure 35. Request the license*

The PIN was correct, and the app shows what you are about to request. **Organisation** is the address of the issuing service, **Network** is the trust network the license belongs to, and the list below shows the type of license on offer.

Check the license type and tap **Request**. To stop here, close the dialog with ✕.

<img src="images/34-license-issued.png" alt="License received" width="270">

*Figure 36. License received*

The issuer has issued the license and the app shows *The license has been issued*. The license appears as a card on the **Licenses** tab, and **History** records **License added**.

Tap the card to see the license's details (see *Your licenses*).

<img src="images/35-license-request-cancelled.png" alt="Cancelled" width="270">

*Figure 37. Cancelled*

You closed the **Request a license** dialog with ✕, so the license was not collected and the app shows *The license request was cancelled*. Licenses already in your wallet are not affected.

If you want the license after all, ask the certification body for a new offer.

## Your licenses

The **Licenses** tab lists every license in your wallet. From here you can open a license, make a PDF copy of it and check whether its status has changed.

<img src="images/36-licenses-list.png" alt="License list" width="270">

*Figure 38. License list*

Each card shows the license type, its **Number**, the date the license was **Issued on** (the date of issue stated on the license itself) and the date it is **Valid until**. A valid license has a plain card; a suspended or revoked license has a red card with its status (see *Suspension and revocation*).

Tap a card to open its details. The app checks the status of your licenses each time you unlock the wallet and when you tap **Refresh licenses**.

<img src="images/37-license-detail.png" alt="License details" width="270">

*Figure 39. License details*

The card has opened to show all data in the license: the license type, the issuing **Organisation**, the **Network**, the validity dates and the current **Status** (*Valid*, *Suspended*, *Revoked* or *Undetermined*). Below **License details** follow the attributes the certification body recorded, such as your name and the training.

Long values are shortened. Press and hold any value to copy it in full. Tap the card's header again to close it.

<img src="images/37-license-detail-2.png" alt="More details and PDF" width="270">

*Figure 40. More details and PDF*

Further down are the remaining attributes, such as the training dates, the place and date of issue, the person who signed the license and the holder identifier.

At the bottom, **Generate PDF** creates a PDF copy of the license.

<img src="images/38-pdf-dialog.png" alt="Generate a PDF" width="270">

*Figure 41. Generate a PDF*

The app asks *Do you want to generate the license as a PDF and share it?* The PDF is a readable copy for printing or sending. It is not the digital license itself, which you present from the app.

Tap **Confirm** to create the PDF, or **Cancel** to go back.

<img src="images/39-pdf-share.png" alt="Share the PDF" width="270">

*Figure 42. Share the PDF*

The PDF is ready and the iOS share sheet opens.

Choose how to send or keep the file, for example by e-mail or a messaging app, **Print**, or **Save to Files**. Close the sheet to return to the license.

<img src="images/40-licenses-refreshed.png" alt="Refresh licenses" width="270">

*Figure 43. Refresh licenses*

**Refresh licenses** asks the register for the current status of every license in your wallet. When it finishes, the app shows *The license list has been refreshed*, and any card whose status changed is updated.

If some statuses cannot be checked, for example without a network connection, the app shows *The status of some licenses could not be checked now. The last known status is shown.* Try again later.

## Presenting a license to a verifier

A verifier, such as an employer or an authority, can ask to see your license. The verifier shows a QR code, for example on a computer screen. You tap **Scan** on the **Licenses** tab, scan the code, choose the license and what to share, and confirm.

<img src="images/46-web-verify-request.png" alt="Web: verification request" width="760">

*Figure 44. Web: verification request*

The verifier's web console shows a QR code with the request and waits with *Waiting for the holder...*.

Scan this code with **Scan** in the app.

*How to get there:* web console, side menu → **Verification** → **New request** (see the web console manual).

<img src="images/47-present-intro.png" alt="What is being asked" width="270">

*Figure 45. What is being asked*

The app has read the request and opens **Present licenses**. It explains that you choose which licenses to present, that the verifier sees only the data you give it, and whether you can revoke access to the presented data later in the list of presentations (what the verifier has already written down cannot be taken back). If the verifier does not accept revocation from the app, it says so here instead. If you opened the request from a link outside the app, you first unlock your wallet with your PIN.

While the app checks the current status of your licenses, it shows *Checking the licenses' current status…*. Then tap **Continue**. The ✕ at the top declines the request.

<img src="images/48b-present-selected.png" alt="Choose a license" width="270">

*Figure 46. Choose a license*

The app lists your licenses with their number, validity and issuing organisation. A license that cannot be presented, for example because it is suspended, is shown greyed out with the reason.

Tap the license you want to present so that it is selected, then tap **Continue**.

<img src="images/49-present-attributes.png" alt="Choose what to share" width="270">

*Figure 47. Choose what to share*

Here you choose how much of the license the verifier receives. The verifier offers the options, for example **All the requested attributes** or **Only the required attributes**, and the list below shows what each option contains.

Tap the option you want. Some data is always shared because the verifier checks the license by it: the license number, the issuer, the schema, the validity and a reference to the license registry. Then tap **Share**.

<img src="images/50-present-success.png" alt="Presentation succeeded" width="270">

*Figure 48. Presentation succeeded*

The verifier has received the license and the app shows *The presentation succeeded*. The app opens the **Presentations** tab, where the new entry shows the license, when you presented it and the verifier.

**History** also records **Presentation made**. See *Presentations and history* for what you can do with the entry.

<img src="images/51-web-verify-result.png" alt="Web: the verifier's result" width="760">

*Figure 49. Web: the verifier's result*

On the verifier's side, the web console shows the outcome, here **VALID**, together with each validity condition it checked and the data you chose to share. It also shows the license's validity, its issuer and accreditation chain, and its record in the register.

The shared data is shown only until the time stated under it, then deleted. The outcome of the check is kept.

<img src="images/54b-present-no-license.png" alt="You have no license yet" width="270">

*Figure 50. You have no license yet*

You scanned a verifier's request, but your wallet holds no license. The app shows *You have no license stored. Add a license first to continue.*, and **Share** stays inactive.

Close the dialog with ✕. Once you have received a license (see *Receiving a license*), ask the verifier for a new request.

<img src="images/52-present-declined.png" alt="Declining" width="270">

*Figure 51. Declining*

You closed the **Present licenses** dialog with ✕ instead of sharing. Nothing was sent to the verifier, and the app shows *The presentation was cancelled*.

If you change your mind, ask the verifier for a new request and scan it again.

<img src="images/53-web-declined.png" alt="Web: declined" width="760">

*Figure 52. Web: declined*

When you decline, the verifier's web console shows *The holder declined the request in the wallet.* straight away.

The verifier can click **New request** to ask again.

## Phone to phone

Holder and verifier can also exchange a license directly between two devices. On the same Wi-Fi network the phones connect straight to each other. When they are not on the same network, they connect through the registry's back-office, which passes on only messages encrypted between the two phones and cannot read them; the holder's phone then needs a connection to the back-office. The holder shows a QR code; the verifier scans it with **Scan the holder's QR code** on the **Verify** tab of the app, or with **Verify from the holder's phone** in the web console (the console reaches the phone only on the same Wi-Fi network). The verifier still needs a network connection to check the license in the registries.

<img src="images/67-present-p2p-qr.png" alt="Holder shows a code" width="270">

*Figure 53. Holder shows a code*

Your phone has opened an exchange and shows a QR code that is valid for 2 minutes; the exact time is under the code. While the screen says *Waiting for the verifier…*, nothing is shared.

Show the code to the verifier. If iOS asks whether Atest may find devices on your local network, tap **Allow**; without it the verifier cannot connect.

*How to get there:* **Licenses** tab → **Present to a verifier**.

<img src="images/68-present-p2p-request.png" alt="The verifier asks" width="270">

*Figure 54. The verifier asks*

The verifier has connected and sent a request. **Asked by** names the verifier, and below it you see which license is requested. **The verifier needs** lists the attributes without which the verification does not go ahead; **And would like** lists optional attributes.

Tick the optional attributes you are willing to share. The verifier sees only the ticked attributes and nothing else of the license. Then scroll down.

<img src="images/68b-present-p2p-confirm.png" alt="Confirm with your PIN" width="270">

*Figure 55. Confirm with your PIN*

At the bottom, a counter shows how many attributes you share. **Always shared** lists the data the verifier checks the license by, such as the license number and issuer, which is always sent.

Enter your wallet PIN in **Wallet PIN** and tap **Share the license**, or tap **Decline** to refuse. If the PIN is wrong, the app shows *Wrong PIN*. You have 5 minutes from the arrival of the request to decide.

<img src="images/69b-present-p2p-shared.png" alt="Shared" width="270">

*Figure 56. Shared*

Your license went to the verifier, and the app says that the verifier sees the result of the verification on their side. **History** records **Presentation made**.

Tap **Done** to return to your licenses, or **New QR code** to present to another verifier.

<img src="images/69c-present-p2p-declined.png" alt="Declined" width="270">

*Figure 57. Declined*

You tapped **Decline**, so the app shows *You declined the request.* Nothing was sent to the verifier.

Tap **Done** to return to your licenses, or **New QR code** if you want to start again.

<img src="images/69-present-p2p-timeout.png" alt="Nobody connected" width="270">

*Figure 58. Nobody connected*

No verifier connected within the 2 minutes the QR code was valid, so the exchange ended and the app shows *The exchange ended without a request.* If a request arrived but you did not answer within 5 minutes, the app shows *The time to answer the verifier ran out* instead.

Tap **New QR code** to show a fresh code, or **Done** to return to your licenses. Check that both devices are online, or on the same Wi-Fi network.

## Presentations and history

The **Presentations** tab lists the licenses you presented to verifiers through a QR code request, so you know which organisation received which data. The **History** tab is a log of everything that happened in the wallet. Both are part of the encrypted backup.

<img src="images/55-presentations-empty.png" alt="No presentations yet" width="270">

*Figure 59. No presentations yet*

You have not presented a license yet, so the **Presentations** tab shows only an explanation. Presentations you make appear here until you revoke access to them.

**Scan QR code** at the top opens the scanner, just like **Scan** on the **Licenses** tab.

<img src="images/56-presentations-list.png" alt="Active presentations" width="270">

*Figure 60. Active presentations*

**Active presentations** lists every presentation you have not revoked, newest first; **Records** gives their number. Each entry shows the license you presented, when you presented it and the verifier that received it.

Tap an entry to see its details, or tap **Manage** to revoke access to entries.

<img src="images/57-presentation-detail.png" alt="Presentation details" width="270">

*Figure 61. Presentation details*

The entry has opened to show its **Presentation details**: the **Presentation ID**, the full identifier of the **Verifier**, the **Network** and the number of **Shared licenses**.

Tap the entry's header again to close it.

<img src="images/58-presentations-manage.png" alt="Manage" width="270">

*Figure 62. Manage*

After you tap **Manage**, each entry gets a checkbox and **Selected** shows how many you have ticked. **Select all** ticks every entry; it reads **All selected** when they all are.

Tick the entries whose access you want to revoke and tap **Revoke**. **Cancel** leaves the list unchanged.

<img src="images/59-presentation-revoked.png" alt="Access revoked" width="270">

*Figure 63. Access revoked*

The app shows *Access is revoked. The verification service no longer has the data you presented.* and the entry leaves the list of active presentations. **History** records **Access revoked**, so you keep a record that the presentation took place.

The verification service deletes the presented data and tells the verifier; the result of the check and its evidence stay with the verifier, and your license is not affected. If the app cannot reach the verifier, or the verifier does not accept revocation from the app, the app removes the entry from your phone only and shows *The presentations are removed from this phone. The verifier could not be told; you can ask it directly to delete your data. History keeps a record.* **History** then records **Presentation removed from the phone**. Only if the wallet itself cannot be changed does the app show *The selected presentations could not be removed. Try again.*, with the entries still selected.

<img src="images/60-history-empty.png" alt="Empty history" width="270">

*Figure 64. Empty history*

Nothing has happened in the wallet yet, so the **History** tab shows only the text *The history of what you did in the wallet appears here.*

Entries appear here as soon as you receive, present or verify a license.

<img src="images/61-history-list.png" alt="History" width="270">

*Figure 65. History*

The **History** tab lists events in the wallet, newest first. Each entry shows what happened, the **Organisation** involved and the date and time. Entries include **License added**, **Presentation made**, **Access revoked**, **Presentation removed from the phone**, **License suspended**, **License reinstated**, **License revoked**, **License expired** and **License verification** for checks you made while signed in.

Press and hold an organisation to copy its full identifier. Phone-to-phone presentations appear here as **Presentation made** but not on the **Presentations** tab, so access to them cannot be revoked from the app.

## Verifying someone else's license

Anyone can use the app to check a license, for example an employer checking an applicant. Signed-in holders use the **Verify** tab. Without a wallet, tap **Verify a license** on the registration screen or **Verify a license without signing in** on the sign-in screen.

<img src="images/62-verify-qr.png" alt="Verify tab" width="270">

*Figure 66. Verify tab*

The **Verify** tab offers two ways to check a license. **Scan the holder's QR code** works without the verification service: the holder taps **Present to a verifier** on the **Licenses** tab, shows a QR code, and the phones connect over the same Wi-Fi or through the back-office (see *Phone to phone*). **Show a request QR code** has the verification service check the license instead: this phone asks the verification service for a request and shows it as a QR code, the holder scans it with **Scan** in their own Atest app and confirms what to share.

The request QR code is made only when you tap **Show a request QR code**, so the screen never waits for the service. After you tap it, the screen shows the code and *Waiting for the holder…* with the time until which the request is valid (10 minutes), as in the next figure. If the service cannot be reached, the app says so, points to **Scan the holder's QR code** and offers **Try the request QR code again**; verifying by scanning the holder's code still works.

*How to get there:* bottom tab bar → **Verify**.

<img src="images/62b-verify-request-qr.png" alt="Request QR code" width="270">

*Figure 67. Request QR code*

After **Show a request QR code** the screen shows the code for the holder to scan with **Scan** in their own Atest app. **New request** creates a fresh code.

<img src="images/62c-verify-service-unavailable.png" alt="Verification service unavailable" width="270">

*Figure 68. Verification service unavailable*

The verification service cannot be reached, so no request QR code can be made. This is not an error of the check itself: **Scan the holder's QR code** still works, because it does not need the service.

Tap **Try the request QR code again** when the connection is back. The same notice appears, with a note that the address of the service is missing, if this version of the app is not configured for it.

<img src="images/65-verify-guest.png" alt="Verifying without signing in" width="270">

*Figure 69. Verifying without signing in*

This is the same verification screen, opened without a wallet. It offers the same two ways as the **Verify** tab, but the result is not stored anywhere afterwards and does not appear in a history.

*How to get there:* registration screen → **Verify a license**, or sign-in screen → **Verify a license without signing in**. The arrow at the top left returns you there.

<img src="images/63-verify-expired.png" alt="Request expired" width="270">

*Figure 70. Request expired*

Nobody answered the request before it expired, so the app shows *The request expired without an answer. Create a new one.* The old QR code no longer works.

Tap **New request** and let the holder scan the new code.

<img src="images/64-verify-result.png" alt="Result: valid" width="270">

*Figure 71. Result: valid*

The holder shared a license and the check is complete. The banner shows the outcome, here **Valid**, with a sentence explaining it, followed by the license type, the time of the check and, under **Presented data**, the attributes the holder chose to share.

Other outcomes are **Not valid**, **Suspended**, **Revoked**, **Expired**, **Not yet valid**, **Untrusted issuer**, **Invalid signature**, **Status unavailable** and **Indeterminate**. Only **Valid** means you can rely on the license.

<img src="images/64b-verify-result-footer.png" alt="Validity and issuer" width="270">

*Figure 72. Validity and issuer*

Further down are the validity dates, the **Issuer**, the **Certification body (TI)** that issued the license and whether its accreditation was in force when it did. A line under the presented data says until when the data is shown; after that it is deleted (15 minutes by default).

Tap **Show verification details** for the individual checks, or **Verify another license** to start again. When you are signed in, the app also records the check in **History**.

<img src="images/64c-verify-details.png" alt="Verification details" width="270">

*Figure 73. Verification details*

**Show verification details** lists each condition the license had to meet, with a tick for each one that passed. It also shows the **Accreditation chain**, from the trusted root through the RootTAO and TAO to the TI that issued the license, and the license's **Record on the governance contract**, including its standing.

Use these details to find out why a license was not valid. Tap **Hide verification details** to close them.

## Suspension and revocation

A certification body can suspend, reinstate or revoke a license in the web console. Ordinary changes follow the four-eyes principle: one status manager proposes and a different status manager approves. For a collected license, the governance contract must also receive the required signer approvals and execute the decision. Emergency suspension is a separate protective route. The holder sees the new status in the app after the next status check.

<img src="images/41-web-suspend-1-propose.png" alt="Web: first person proposes suspension" width="760">

*Figure 74. Web: first person proposes suspension*

In the web console, a status manager has clicked **Suspend** next to your license on the **Lifecycle** page. In this form they choose a **Reason** and may add a **Note**.

They click **Propose**. A proposal on its own changes nothing. A second status manager must approve it, and the required ledger decision must be executed before the license's status changes.

*How to get there:* web console, signed in as a status manager of the TI, side menu → **Lifecycle** → **Suspend** (see the web console manual).

<img src="images/41-web-suspend-2-approve.png" alt="Web: second person approves" width="760">

*Figure 75. Web: second person approves*

A second status manager, signed in with a different account, sees the proposal under **Pending proposals** with the action, the person who proposed it and the reason.

They click **Approve** to complete the staff approval, or **Reject** to refuse it. Approval alone does not confirm that the governance contract has executed the change; the web console shows its progress.

<img src="images/41-web-suspend-3-done.png" alt="Web: suspended" width="760">

*Figure 76. Web: suspended*

The suspension has taken effect. The license is now listed as **suspended** and counted under **Suspended**. Suspension is temporary: the row now offers **Reinstate**, which also needs independent staff approval and the required ledger decision, and **Revoke**. Reinstatement does not extend the license's validity dates.

From now on, verifiers checking the license see it as suspended.

<img src="images/42-license-suspended.png" alt="Phone: suspended license" width="270">

*Figure 77. Phone: suspended license*

After the next status check, when you unlock the wallet or tap **Refresh licenses**, the card turns red and shows **Status: Suspended**. **History** records **License suspended**.

The license stays in your wallet but cannot be presented while it is suspended. Contact the certification body to find out why and whether it will be reinstated.

<img src="images/54-present-none.png" alt="A suspended license cannot be shared" width="270">

*Figure 78. A suspended license cannot be shared*

A verifier asked for a license while yours is suspended. The license is greyed out with *Suspended — cannot be presented*, and the app shows *None of your licenses can be presented now.* **Share** stays inactive.

Close the dialog with ✕. You can present the license again once it is reinstated.

<img src="images/43-web-revoke-1-propose.png" alt="Web: revocation proposed" width="760">

*Figure 79. Web: revocation proposed*

To withdraw a license for good, a status manager clicks **Revoke**, chooses a **Reason**, may add a **Note** and clicks **Propose**. A license can be revoked whether it is valid or suspended.

As with suspension, the proposal still needs a second status manager's approval and the required ledger decision.

<img src="images/43-web-revoke-2-approve.png" alt="Web: revocation approved" width="760">

*Figure 80. Web: revocation approved*

A second status manager sees the revocation under **Pending proposals** and clicks **Approve**, or **Reject** to refuse it.

<img src="images/43-web-revoke-3-done.png" alt="Web: waiting for the time lock" width="760">

*Figure 81. Web: waiting for the time lock*

The revocation has staff approval but has not yet taken effect. The contract still needs its required signer roles. Once their quorum is reached, the time lock starts, 24 hours by default; the decision can be executed only after that delay. Until execution, the license keeps its previous status (here **suspended**) and its row shows *awaiting approval*.

The waiting period gives the certification body time to notice and stop a mistaken revocation.

<img src="images/44-license-revoked.png" alt="Phone: revoked license" width="270">

*Figure 82. Phone: revoked license*

After the revocation takes effect and the app checks the status again, the card turns red and shows **Status: Revoked**. **History** records **License revoked**.

A revoked license cannot be presented, and verifiers see it as revoked.

> **Note:** Revocation is permanent. If you think the revocation is a mistake, contact the certification body; it would have to issue a new license.

## Your identity (DID)

Your wallet has its own decentralised identifier (DID), created automatically with the wallet. You can view it with **⋯ → Manage DIDs**.

<img src="images/70-dids.png" alt="My identities" width="270">

*Figure 83. My identities*

**My identities** shows your wallet's DID, a long identifier that starts with `did:key:`. It stays on this phone and is never sent to anyone; you do not need it to receive or present licenses.

Press and hold the DID to copy it, for example if support staff ask for it. Tap the arrow at the top left to go back.

*How to get there:* ⋯ menu → **Manage DIDs**.

## Organisation profile (for certification bodies)

Staff of an accredited certification body (TI) can issue and verify licenses from the phone. A TI is accredited by a TAO (trusted accreditation organisation), which is in turn accredited by the RootTAO. TAOs and the RootTAO work only in the web console.

The organisation profile is separate from the personal wallet: it has its own PIN, needs no recovery phrase and can exist with or without a personal wallet on the same phone. Open it with **⋯ → Switch to organisation**, **Sign in as an organisation** on the sign-in screen, or **For organisations** on the registration screen.

<img src="images/72-org-signin.png" alt="Organisation sign-in" width="270">

*Figure 84. Organisation sign-in*

The **Organisation** screen links this phone to your certification body's account. The **Sign in** tab is for an account that already exists in the web console.

Enter the **Username** and **Password** of your web console account and tap **Sign in**. Only accounts of a TI can sign in here.

*How to get there:* ⋯ menu → **Switch to organisation**, sign-in screen → **Sign in as an organisation**, or registration screen → **For organisations**.

<img src="images/73-org-register.png" alt="Register with an invitation" width="270">

*Figure 85. Register with an invitation*

The **Register** tab is for a certification body that has no account yet. The TAO that selected the organisation as a TI gives it an invitation; the invitation works once.

Enter the **Invitation from the TAO**, choose a **Username** and a **Password** of at least 15 characters, repeat the password and tap **Register and sign in**. If the invitation has expired or was already used, ask the TAO for a new one.

<img src="images/74-org-signin-error.png" alt="Wrong username or password" width="270">

*Figure 86. Wrong username or password*

The account could not be signed in with the details you entered, so the app shows *Wrong username or password.* and stays on this screen.

Check the spelling and try again. If the account belongs to a TAO or the RootTAO, the app says so instead: those accounts work only in the web console.

<img src="images/75-org-pin.png" alt="Choose a profile PIN" width="270">

*Figure 87. Choose a profile PIN*

You are signed in. The box at the top names your organisation and shows until when it is accredited. Now you choose the PIN that unlocks the organisation profile on this phone; it can differ from your personal wallet PIN.

Enter a PIN of at least four digits in **Organisation PIN** and **Repeat the PIN**, then tap **Create profile**. The web console password is not stored on the phone.

<img src="images/76-org-issue-signin.png" alt="Organisation password" width="270">

*Figure 88. Organisation password*

The organisation profile has three tabs: **Issue**, **Verify** and **History**. Before you can issue, the **Issue** tab asks for your web console password again. The sign-in lasts 15 minutes and ends as soon as the app locks.

Enter the **Password** and tap **Sign in**.

<img src="images/77-org-issue-form.png" alt="Issue a license" width="270">

*Figure 89. Issue a license*

The issue form shows your organisation and its accreditation date at the top. **Internal holder reference** is your own key into your records, such as a file number; never enter the holder's name here. Under **License details** follow the attributes of the license. Some are fixed by the license type, such as **Role** and **ECSF role profile**; they are shown shaded and cannot be edited. **Date of issue** is the day the license's validity starts.

Fill in all required fields; fields marked *(optional)* can stay empty. If the form shows **Kind of license**, choose the kind first. Then tap **Issue the license** at the bottom.

<img src="images/77-org-issue-form-2.png" alt="Date fields" width="270">

*Figure 90. Date fields*

Tapping a date field, such as **Date of issue**, opens a calendar. The arrows change the month.

Tap the date and then **Done**. **Cancel** closes the calendar without changing the field.

<img src="images/78-org-offer.png" alt="Offer ready" width="270">

*Figure 91. Offer ready*

The license has been registered and is ready for the holder to collect. The screen shows the QR code of the offer, the **PIN for the holder** and the time until which the offer is valid. **History** records **License issued**.

Let the holder scan the code with **Scan** in their app, and tell them the PIN separately. **Share the link** sends the offer as a link instead; the PIN still has to travel separately. **Issue another license** clears the form.

<img src="images/80-org-login.png" alt="Unlocking the organisation profile" width="270">

*Figure 92. Unlocking the organisation profile*

When the organisation profile is locked, the sign-in screen shows **Organisation login** with your organisation's name.

Enter the organisation profile's PIN in **Access PIN** and tap **Unlock**. **Switch to license holder** opens the personal wallet's sign-in instead.

<img src="images/81-org-verify.png" alt="Organisation: Verify tab" width="270">

*Figure 93. Organisation: Verify tab*

The organisation's **Verify** tab works like the holder's (see *Verifying someone else's license*): it shows a request as a QR code for the holder to scan, or scans the holder's code over Wi-Fi.

Checks you make here appear on the organisation's **History** tab.

<img src="images/82-org-history.png" alt="Organisation: History tab" width="270">

*Figure 94. Organisation: History tab*

The organisation's **History** tab lists what was done in the organisation profile on this phone: **License issued** for each offer you created and **License verification** for each check. Here it is still empty.

Entries appear as soon as you issue or verify a license in the organisation profile.

<img src="images/79-org-menu.png" alt="Organisation menu" width="270">

*Figure 95. Organisation menu*

The ⋯ menu of the organisation profile has a violet header and fewer entries than the holder's, because the profile has no DIDs of its own.

It offers **Switch to license holder**, **Terms of use**, **Sign out**, **Switch to Slovak** (or **Switch to English**) and **Delete account**, which removes the organisation profile from this phone.

<img src="images/79b-org-delete-dialog.png" alt="Remove the organisation profile" width="270">

*Figure 96. Remove the organisation profile*

**Delete account** in the organisation profile asks *Do you really want to delete the organisation's profile?* Deleting removes the profile from this phone: its PIN and history.

Tap **Confirm** to delete or **Cancel** to keep it. The organisation's web console account stays, and so does the personal wallet; you can set up the profile again by signing in.

<img src="images/84-org-revoked-login.png" alt="Accreditation revoked" width="270">

*Figure 97. Accreditation revoked*

The organisation's accreditation, or that of the TAO that selected it, has been revoked. The app locks the organisation profile at once and shows **Accreditation revoked** with the date. The profile can no longer sign in, and the licenses it issued are suspended and proposed for revocation.

You can still tap **Switch to license holder** or **Verify a license without signing in**. **Remove the organisation profile from this device** deletes the unusable profile.

*How to get there:* open the app on a phone whose organisation profile belongs to a TI that has lost its accreditation, or whose TAO has.

<img src="images/85-org-revoked-remove-alert.png" alt="Remove the revoked profile" width="270">

*Figure 98. Remove the revoked profile*

The app asks *Remove the organisation profile?* Removing deletes the organisation profile and its history from this phone. The personal wallet stays.

Tap **Remove** to delete the profile, or **Cancel** to keep it.

<img src="images/83-org-deeplink-warning.png" alt="License links need the personal wallet" width="270">

*Figure 99. License links need the personal wallet*

You opened a license link, such as an offer or a request to present, on a phone that has only an organisation profile. Only the personal wallet receives and presents licenses, so the app shows *Only the license holder's wallet takes and presents licenses. Create it and open the link again.*

Create the personal wallet (see *First launch and creating a wallet*), then open the link again.
