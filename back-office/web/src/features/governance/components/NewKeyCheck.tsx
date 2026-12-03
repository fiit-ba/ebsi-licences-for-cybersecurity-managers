// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { useState } from 'react';
import { explainVoteError, keyOfTi } from '../../../blockchain/governance.ts';
import { t } from '../../../shared/i18n/index.ts';
import Button from '../../../shared/ui/Button.tsx';
import Field from '../../../shared/ui/Field.tsx';
import FormActions from '../../../shared/ui/FormActions.tsx';
import Notice from '../../../shared/ui/Notice.tsx';
import TextInput from '../../../shared/ui/TextInput.tsx';
import { ADDRESS } from '../rules/ruleChange.ts';

/**
 * Ask each TI's contract whether a key is one of its own, before a cosigner (the supervisory
 * authority) adds the key to its DID document: a key a TI registered signs for the TI only, so the
 * authority would lose its voice with it.
 * @param options - Component inputs: {tis}, the TIs with their contracts.
 * @returns The rendered React content, or nothing without a TI to ask about.
 */
export default function NewKeyCheck(options) {
  const tis = (options.tis ?? []).filter((item) => item.contract);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  if (!tis.length) return null;

  /**
   * Read the key's role for every TI from the ledger.
   * @returns Completion; the result or refusal is shown.
   */
  async function check() {
    setBusy(true);
    setResult(null);
    try {
      const found = await Promise.all(
        tis.map(async (item) => ({
          item,
          ...(await keyOfTi(item.contract, item.did, address.trim())),
        })),
      );
      const taken = found.filter((answer) => answer.stored);
      setResult(
        taken.length
          ? {
              tone: 'err',
              text: t(
                'Nepoužívajte ho: je to kľúč TI {0}. V DID dokumente spolupodpisovateľa by podpisoval za TI, nie za neho.',
                [taken.map((answer) => answer.item.name).join(', ')],
              ),
            }
          : {
              tone: 'ok',
              text: t('Kľúč nepatrí žiadnej TI ({0}); do DID dokumentu ho možno pridať.', [
                found.length,
              ]),
            },
      );
    } catch (e) {
      setResult({ tone: 'err', text: explainVoteError(e) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="footnote">
      <summary>{t('Overiť nový kľúč pred pridaním do DID dokumentu')}</summary>
      <Field
        id="g-new-key"
        label={t('Adresa nového kľúča')}
        hint={t(
          'Orgán dohľadu takto overí, že kľúč, ktorý chce pridať do svojho DID, si medzitým nezaregistrovala niektorá TI.',
        )}
      >
        <TextInput
          id="g-new-key"
          value={address}
          placeholder="0x…"
          onChange={(e) => setAddress(e.target.value)}
        />
      </Field>
      <FormActions>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || !ADDRESS.test(address.trim())}
          onClick={check}
        >
          {busy ? t('Overuje sa…') : t('Overiť kľúč')}
        </Button>
      </FormActions>
      {result && <Notice tone={result.tone}>{result.text}</Notice>}
    </details>
  );
}
