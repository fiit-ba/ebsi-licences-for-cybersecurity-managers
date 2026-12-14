// English locale, for the language switch (src/constants/i18n.ts). The keys
// follow ./sk.ts, the default; the type below makes a missing one an error.
import localeSK from '@features/presentations/screens/Presentations/i18n/sk'

const localeEN: typeof localeSK = {
  TITLE: 'Presentations',
  PLACEHOLDER_TITLE: 'Presentations',
  PLACEHOLDER_TEXT:
    'Licenses you presented appear here. When you revoke access to the data, the verification service deletes it and the verifier is told. If the verifier cannot be told, the presentation is removed from this phone only.',
  SCAN_QR: 'Scan QR code',
  CREDENTIAL_DETAILS_ISSUER: 'Organisation',
  INFORMATION: 'Shared data',
  DATE: 'Date',
  ORGANIZATIONS: 'Organisations',
  SUCCESS_MESSAGE: 'Access is revoked. The verification service no longer has the data you presented.',
  CREDENTIAL: 'License: ',
  PRESENTED: 'Presented',
  ACTIVE_PRESENTATIONS: 'Active presentations',
  ACTIVE_COUNT: 'Records: {{count}}',
  MANAGE: 'Manage',
  CANCEL: 'Cancel',
  REVOKE: 'Revoke',
  SELECTED_COUNT: 'Selected: {{count}}',
  SELECT_ALL: 'Select all',
  ALL_SELECTED: 'All selected',
  NO_ACTIVE_PRESENTATIONS: 'There are no active presentations.',
  ERROR_MESSAGE: 'The selected presentations could not be removed. Try again.',
  REMOVED_MESSAGE:
    'The presentations are removed from this phone. The verifier could not be told; you can ask it directly to delete your data. History keeps a record.',
  PRESENTED_AT: 'Presented {{date}}',
  VERIFIER: 'Verifier',
  PRESENTATION_ID: 'Presentation ID',
  NETWORK: 'Network',
  SHARED_LICENCES: 'Shared licenses',
  LEGACY_RECORD: 'Older record – the verifier was not stored',
  UNKNOWN_CREDENTIAL: 'Unknown license type',
  DETAILS: 'Presentation details',
}

export default localeEN
