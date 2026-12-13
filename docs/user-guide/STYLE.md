# Figure text style sheet (internal, not for handover)

Applies to `mobile/README.md` and `web/README.md`. Edit text only: never change `<img>` tags,
image file names, figure numbers, figure order or `##` sections.

## Shape of every figure

```markdown
<img src="images/…" alt="…" width="…">

*Figure N. Short noun phrase*

One to three full sentences: what you see on this screen and why it matters.

What you can do here, with **UI labels** in bold and *app messages* in italics.

*How to get there:* Path to the screen, only when it is not the result of the previous figure.

> **Note:** Warning about something irreversible or surprising.
```

1. **Caption** `*Figure N. Name*`: noun phrase, sentence case, no final period. Keep the
   existing name unless it is unclear; if you change it, change the `alt` text to match.
2. **Explanation**: 1–3 complete sentences. Second person ("you"), present tense, plain
   language. No fragments ("Who received which license, and when." → write a sentence).
   No developer jargon, file paths or internal names unless the screen shows them
   (a URL the user must type, such as `/password_reset/`, is allowed in `code`).
3. **Actions**: UI labels in **bold**, exactly as on screen (check the image or the i18n
   `en` strings). Messages the app shows in *italics*, exactly as shown. A numbered list
   only for a real multi-step procedure; otherwise prose. Error/empty states: say what
   caused it and how to fix it.
4. **How to get there**: the literal prefix `*How to get there:*` (not "How to get here").
   Use it when the screen is reached by a new menu entry, a different account/role, or a
   special precondition. Omit it when the screen simply follows from the previous figure.
   Write the path with `→` between steps, UI labels in bold:
   `*How to get there:* side menu → **Issue** → **Bulk issue**.`
5. **Notes**: irreversible actions, data loss and surprising behaviour go in a
   `> **Note:** …` block quote, one per figure at most. Not for ordinary tips.
6. **Terminology**: web guide and system overview say *licence*; mobile guide says
   *license* (as the UIs do). Within a guide, one word per concept (e.g. always *recovery
   phrase*, not *security phrase*, unless quoting a UI label). British spelling
   (*organisation*, *authorise*; the mobile guide writes *licence* only inside quoted
   labels that use it). Roles: **RootTAO**,
   **TAO**, **TI** as defined in the web intro. Say *the app* (mobile) and *the console* (web).
7. **Truth**: check every claim about behaviour against the code
   (`holder-wallet/src`, `back-office/web/src`, `back-office/server`) or the image. Do not
   invent behaviour. Do not add self-deprecating remarks; describe what the feature does.
   For presentations, describe **Archive** as archiving; you may say the verifier keeps
   presented data only for a limited time.
8. **Uncertain details**: keep the level of detail. If you are not sure a detail is
   correct, word it more generally; if it is also unimportant, leave it out.
9. Section intros (text right under `##`) may be improved: 1–3 sentences on what the
   section covers and who it is for.

## Before / after

### Web, error state with only a "How to get here" line

Before:

```markdown
*Figure 4. Wrong user name or password*

*How to get here:* Enter a wrong password.
```

After:

```markdown
*Figure 4. Wrong user name or password*

The console could not match the user name and password you entered, so you stay on the
sign-in screen. For security, it does not say which of the two was wrong.

Check the spelling and keyboard language, then try again. If you have forgotten your
password, see *Password recovery*.
```

(No "How to get there": it follows from the sign-in form in the previous figures.)

### Mobile, fragment caption

Before:

```markdown
*Figure 24. Wrong PIN*

An *Incorrect PIN* message appears; try again.
```

After:

```markdown
*Figure 24. Wrong PIN*

The PIN you entered does not match the one set for this wallet, so the wallet stays
locked and the app shows *Incorrect PIN*.

Enter the PIN again and tap **Unlock**. If you have forgotten it, create a new wallet and
restore it with your recovery phrase (see *Restoring a wallet*).
```

### Web, new menu entry plus an irreversible action

Before:

```markdown
*Figure 50. Revoke a licence*

*How to get here:* Licence detail → Revoke.
```

After:

```markdown
*Figure 50. Revoke a licence*

Revoking ends the licence's validity for good. Verifiers checking it afterwards see
it as revoked.

Choose a **Reason**, then click **Revoke** and confirm.

*How to get there:* side menu → **Licences** → open a licence → **Revoke**.

> **Note:** Revocation cannot be undone. To stop a licence temporarily, suspend it instead.
```

(The labels and behaviour in these examples show the shape only; always take facts from
the screen and the code.)
