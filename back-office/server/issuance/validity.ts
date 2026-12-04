import { IssuanceError } from './claims.ts';
import { IssuanceInputError } from './input.ts';

/** Years a licence is valid unless its issuer says otherwise (NBÚ certification scheme, 5.1). */
export const defaultYears = 3;

const epoch = (date: Date) => Math.floor(date.getTime() / 1000);

/**
 * The same instant the given number of calendar years later.
 * @param timestamp - Seconds since the epoch.
 * @param years - Whole years to add.
 * @returns Seconds since the epoch; 29 February moves to 1 March in a common year.
 */
export function yearsLater(timestamp: number, years: number) {
  const date = new Date(timestamp * 1000);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return epoch(date);
}

/**
 * A certificate's date of issue, when its attributes give one.
 * @param claims - Normalized certificate attributes.
 * @returns The `issueDate` (YYYY-MM-DD), or undefined.
 */
export function issueDateOf(claims: Record<string, unknown>) {
  const value = claims.issueDate;
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

/**
 * The start of a day in UTC.
 * @param date - A date (YYYY-MM-DD).
 * @returns Seconds since the epoch at 00:00:00Z that day.
 */
export function dayStart(date: string) {
  return Date.parse(`${date}T00:00:00Z`) / 1000;
}

/**
 * The validity a certificate is registered with. A licence's validity starts on its date of
 * issue: the licence schema makes `issueDate` the UTC date of `validFrom` and `issuanceDate`,
 * and the certification scheme makes it valid for three years from that day. So with an
 * `issueDate`, validity starts at the day's start (UTC) unless the issuer gives another instant
 * of that day, and ends three years later unless the issuer gives the end. Without one, the
 * issuer's dates stay as given and signing fills in the rest.
 * @param claims - Normalized certificate attributes.
 * @param explicit - The validity the issuer requested, if any.
 * @param now - The current time, in milliseconds.
 * @returns The validity to register.
 * @throws IssuanceInputError for a start on another day or an end before the start;
 * IssuanceError for a licence that would already have expired.
 */
export function registeredValidity(
  claims: Record<string, unknown>,
  explicit: { valid_from: Date | null; valid_until: Date | null },
  now = Date.now(),
) {
  const issueDate = issueDateOf(claims);
  if (!issueDate) return explicit;
  if (explicit.valid_from && explicit.valid_from.toISOString().slice(0, 10) !== issueDate)
    throw new IssuanceInputError({
      valid_from: ['valid_from must fall on the date of issue (issueDate), in UTC.'],
    });
  const from = explicit.valid_from ?? new Date(dayStart(issueDate) * 1000);
  const until = explicit.valid_until ?? new Date(yearsLater(epoch(from), defaultYears) * 1000);
  if (+until <= +from)
    throw new IssuanceInputError({ non_field_errors: ['valid_until must be after valid_from.'] });
  if (+until <= now)
    throw new IssuanceError(
      400,
      'InvalidClaims',
      'A licence issued on this date has already expired.',
      { missing: [], invalid: ['issueDate'] },
    );
  return { valid_from: from, valid_until: until };
}
