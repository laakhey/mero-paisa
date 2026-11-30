/**
 * Reads a bank or wallet alert ("Rs 1,250.00 debited from A/C XX1234 at
 * DARAZ on 28-11-2026") into the fields of a new transaction.
 *
 * The result is only ever a suggestion shown in the transaction form; the
 * user reviews and saves it. So the parser prefers returning null over
 * guessing: no clear debit/credit keyword or no amount means no suggestion.
 */

import { addDays, fromBs, toDayKey, type DayKey } from './dates';
import { fractionDigits, parseAmount } from './money';

export type ParsedSms = {
  type: 'expense' | 'income';
  /** Minor units. */
  amount: number;
  /** Local AD day; the message's own date when it has a plausible one, else the fallback day. */
  occurredOn: DayKey;
  /** Last digits of the account number, e.g. "1234". */
  accountHint: string | null;
  /** Shop or person the money went to or came from. */
  counterparty: string | null;
  /** Bank's transaction reference. */
  reference: string | null;
};

/** Messages that mention money but are not a completed transaction (codes, failures, requests, future debits). */
const REJECT =
  /\b(?:otp|one[- ]time password|verification code|failed|declined|unsuccessful|insufficient|payment request|money request|requested|will be (?:debited|credited|deducted))\b/i;
/** A reversed debit puts the money back, whatever keyword comes first. */
const REVERSAL = /\brevers(?:ed|al)\b/i;

const EXPENSE = /\b(?:debited|debit of|withdrawn|withdrawal|spent|paid|purchase|sent|transferred to)\b/i;
const INCOME = /\b(?:credited|received|deposited|refunded|refund of|cashback)\b/i;

// Amount after a currency marker: "Rs.1,250.00", "NPR 500", "₹ 99.5", "रु 200".
const CURRENCY_AMOUNT = /(?:NPR|NRs\.?|INR|USD|Rs\.?|₹|रु\.?)\s*(\d[\d,]*(?:\.\d+)?)/gi;
// Amount before a currency code: "1,250.00 NPR".
const AMOUNT_CURRENCY = /(\d[\d,]*(?:\.\d+)?)\s*(?:NPR|INR|USD)\b/gi;
// Amount without a marker, after a phrase like "debited by 500" or "amount: 500".
const BARE_AMOUNT = /\b(?:by|of|amount|amt)\s*[:\-]?\s*(\d[\d,]*(?:\.\d+)?)/gi;
// An amount right after these words is a balance or limit, not the transaction.
const NOT_THE_AMOUNT = /(?:bal(?:ance)?|avl|available|limit)\b[^0-9]{0,15}$/i;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseBankSms(text: string, currency: string, fallbackDay: DayKey): ParsedSms | null {
  const body = text.replace(/\s+/g, ' ').trim();
  if (!body || REJECT.test(body)) return null;

  const type = detectType(body);
  if (!type) return null;
  const amount = findAmount(body, currency);
  if (amount === null || amount <= 0) return null;

  return {
    type,
    amount,
    occurredOn: findDate(body, fallbackDay) ?? fallbackDay,
    accountHint: findAccountHint(body),
    counterparty: findCounterparty(body),
    reference: findReference(body),
  };
}

/** The keyword that comes first decides: "debited ... credited to beneficiary" is an expense. */
function detectType(body: string): 'expense' | 'income' | null {
  if (REVERSAL.test(body)) return 'income';
  const debit = body.search(EXPENSE);
  const credit = body.search(INCOME);
  if (debit < 0 && credit < 0) return null;
  if (credit < 0) return 'expense';
  if (debit < 0) return 'income';
  return debit < credit ? 'expense' : 'income';
}

function findAmount(body: string, currency: string): number | null {
  for (const pattern of [CURRENCY_AMOUNT, AMOUNT_CURRENCY, BARE_AMOUNT]) {
    for (const match of body.matchAll(pattern)) {
      if (NOT_THE_AMOUNT.test(body.slice(0, match.index))) continue;
      const amount = toMinor(match[1], currency);
      if (amount !== null) return amount;
    }
  }
  return null;
}

/** "1,250.00" -> minor units; extra trailing zeros ("500.000") are dropped, other extra digits reject. */
function toMinor(raw: string, currency: string): number | null {
  const [whole, fraction = ''] = raw.replace(/,/g, '').split('.');
  const digits = fractionDigits(currency);
  if (fraction.length > digits && /[^0]/.test(fraction.slice(digits))) return null;
  const trimmed = fraction.slice(0, digits);
  return parseAmount(trimmed ? `${whole}.${trimmed}` : whole, currency);
}

/**
 * Finds a date written as 2026-11-28, 28/11/2026, 28-11-26, 28 Nov 2026 or Nov 28, 2026.
 * Years well past the fallback year are Bikram Sambat (2083-08-12) and are
 * converted to AD. Dates after the fallback day or more than a year before it
 * are ignored, since they are more likely a due date or a misread number.
 */
function findDate(body: string, fallbackDay: DayKey): DayKey | null {
  const candidates: [number, number, number][] = [];
  for (const m of body.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) {
    candidates.push([Number(m[1]), Number(m[2]), Number(m[3])]);
  }
  for (const m of body.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/g)) {
    candidates.push([fullYear(m[3]), Number(m[2]), Number(m[1])]);
  }
  for (const m of body.matchAll(/\b(\d{1,2})[-\s]?([A-Za-z]{3})[a-z]*[-\s,]*(\d{4}|\d{2})\b/g)) {
    const month = MONTHS.indexOf(m[2].toLowerCase());
    if (month >= 0) candidates.push([fullYear(m[3]), month + 1, Number(m[1])]);
  }
  for (const m of body.matchAll(/\b([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/g)) {
    const month = MONTHS.indexOf(m[1].toLowerCase());
    if (month >= 0) candidates.push([Number(m[3]), month + 1, Number(m[2])]);
  }

  const adYear = Number(fallbackDay.slice(0, 4));
  for (const [y, m, d] of candidates) {
    const day = y > adYear + 1 ? bsToAd(y, m, d) : adDay(y, m, d);
    if (day && day <= fallbackDay && day >= addDays(fallbackDay, -366)) return day;
  }
  return null;
}

function fullYear(raw: string): number {
  return raw.length === 2 ? 2000 + Number(raw) : Number(raw);
}

function adDay(y: number, m: number, d: number): DayKey | null {
  const date = new Date(y, m - 1, d);
  // Rejects 31-02 and the like, which Date silently rolls over.
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return toDayKey(date);
}

function bsToAd(y: number, m: number, d: number): DayKey | null {
  if (m < 1 || m > 12 || d < 1 || d > 32) return null;
  try {
    return fromBs(y, m, d);
  } catch {
    return null;
  }
}

function findAccountHint(body: string): string | null {
  const masked = body.match(/[xX*#]{2,}[-\s]?(\d{3,})/);
  const labelled = body.match(
    /\b(?:a\/c|acct?|account|card)\.?\s*(?:no\.?|number|ending(?:\s+(?:in|with))?)?\s*[:#]?\s*[xX*#.\-]*(\d{3,})/i
  );
  const digits = masked?.[1] ?? labelled?.[1];
  return digits ? digits.slice(-4) : null;
}

const NOT_A_NAME = /^(?:your|you|a\/c|ac|acct|account|rs|npr|inr|the|bank|wallet|mobile|self)\b/i;

function findCounterparty(body: string): string | null {
  const pattern = /\b(?:at|to|from|by)\s+([A-Za-z][A-Za-z0-9&'._\- ]{1,39}?)(?=\s+(?:on|via|ref|for|at|with|from|is|has|dated|txn|avl|bal|balance|available)\b|[.,;:(]|$)/gi;
  for (const match of body.matchAll(pattern)) {
    const name = match[1].trim();
    if (name.length >= 2 && !NOT_A_NAME.test(name) && !/\d{4,}/.test(name)) return name;
  }
  return null;
}

function findReference(body: string): string | null {
  // \b after the keyword so "transferred" or "refund" are not read as "trans" / "ref" + id.
  const pattern = /\b(?:ref(?:erence)?|txn|trans(?:action)?)\b\.?\s*(?:id|no\.?|#)?\s*[:#\-]?\s*([A-Za-z0-9]{4,})/gi;
  for (const match of body.matchAll(pattern)) {
    if (/\d/.test(match[1])) return match[1];
  }
  return null;
}

/** Note text for the form, e.g. "Daraz (ref 123456)"; fits the 140-character note limit. */
export function smsNote(parsed: ParsedSms): string {
  const parts = [parsed.counterparty, parsed.reference ? `(ref ${parsed.reference})` : null].filter(Boolean);
  return (parts.length > 0 ? parts.join(' ') : 'From bank SMS').slice(0, 140);
}

const GENERIC_WORDS = new Set(['bank', 'account', 'acc', 'cash', 'wallet', 'savings', 'saving', 'current', 'card', 'credit', 'debit', 'main', 'my', 'ltd', 'limited']);

/**
 * Picks the account the message is about: first by the account number's last
 * digits appearing in an account's name ("NIC Asia 1234"), then by a
 * distinctive word of exactly one account's name appearing in the message
 * ("Nabil" in "Nabil Bank"). Returns null rather than guess between several.
 */
export function matchAccount(
  accounts: readonly { id: number; name: string }[],
  parsed: Pick<ParsedSms, 'accountHint'>,
  text: string
): number | null {
  if (parsed.accountHint) {
    const byDigits = accounts.filter((a) => a.name.includes(parsed.accountHint!));
    if (byDigits.length === 1) return byDigits[0].id;
  }
  const words = new Set(text.toLowerCase().match(/[a-z]{3,}/g) ?? []);
  const byName = accounts.filter((a) =>
    (a.name.toLowerCase().match(/[a-z]{3,}/g) ?? []).some((w) => !GENERIC_WORDS.has(w) && words.has(w))
  );
  return byName.length === 1 ? byName[0].id : null;
}
