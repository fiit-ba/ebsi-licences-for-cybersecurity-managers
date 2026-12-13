// This file was written in 2026 by the Faculty of Informatics and Information
// Technologies for the Professional License Registry. It is licensed under
// the MIT License (see LICENSE).

import { t } from '../../../shared/i18n/index.ts';
import Panel from '../../../shared/ui/Panel.tsx';
import NewKeyCheck from './NewKeyCheck.tsx';
import RoleVoter from './RoleVoter.tsx';

/**
 * Render the roles the operator votes in for the TI shown, each with a key KMS protects, and the
 * check a cosigner makes before it adds a key to its DID document.
 * @param options - Existing component inputs: {roles, available, role, onRole, ti, tis}.
 * @returns The rendered React content.
 */
export default function VotingPanel(options) {
  const { roles, available = [], role, onRole, ti, tis = [] } = options;

  return (
    <Panel
      hint={t(
        'Návrh na chaine otvorí back-office, keď pracovník navrhne zmenu v Životnom cykle — a jeho rola ho zároveň podpíše. Tu sa pridávajú ďalšie podpisy, návrh sa vykonáva alebo vetuje.',
      )}
      title={t('Hlasovanie')}
    >
      <RoleVoter roles={roles} available={available} role={role} onRole={onRole} ti={ti} />
      <NewKeyCheck tis={tis} />
    </Panel>
  );
}
