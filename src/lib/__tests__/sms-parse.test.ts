import { matchAccount, parseBankSms, smsNote } from '../sms-parse';

const TODAY = '2026-11-30';
const parse = (text: string, currency = 'NPR') => parseBankSms(text, currency, TODAY);

describe('parseBankSms', () => {
  it('reads a card purchase debit', () => {
    expect(parse('Dear Customer, your A/C XX1234 has been debited by NPR 1,250.00 at DARAZ on 28-11-2026. Avl Bal NPR 45,000.00')).toEqual({
      type: 'expense',
      amount: 125000,
      occurredOn: '2026-11-28',
      accountHint: '1234',
      counterparty: 'DARAZ',
      reference: null,
    });
  });

  it('reads a credit with a reference', () => {
    expect(parse('Rs.5,000 credited to your A/C ***9876 from RAM SHARMA. Ref: FT2611300045. Bal Rs 12,345.67')).toMatchObject({
      type: 'income',
      amount: 500000,
      occurredOn: TODAY,
      accountHint: '9876',
      counterparty: 'RAM SHARMA',
      reference: 'FT2611300045',
    });
  });

  it('reads wallet payments and receipts', () => {
    expect(parse('You have paid Rs 350 to Bhatbhateni Supermarket. Txn ID 88123456.')).toMatchObject({
      type: 'expense',
      amount: 35000,
      counterparty: 'Bhatbhateni Supermarket',
      reference: '88123456',
    });
    expect(parse('You have received NPR 2000 from Sita via eSewa.')).toMatchObject({ type: 'income', amount: 200000, counterparty: 'Sita' });
  });

  it('lets the first keyword decide the direction', () => {
    expect(parse('NPR 500 debited from A/C XX12 and credited to A/C XX34')?.type).toBe('expense');
    expect(parse('NPR 500 credited to your account after refund of a debit')?.type).toBe('income');
  });

  it('skips balances and limits when finding the amount', () => {
    expect(parse('Avl Bal NPR 90,000.00. NPR 1,000 withdrawn at ATM')?.amount).toBe(100000);
    expect(parse('Your account has been debited by 750.50. Available balance 10,000')?.amount).toBe(75050);
  });

  it('reads Indian rupee formats', () => {
    expect(parse('₹1,00,000.00 debited from a/c **5678 on 29-Nov-26', 'INR')).toMatchObject({
      amount: 10000000,
      occurredOn: '2026-11-29',
      accountHint: '5678',
    });
  });

  it('converts Bikram Sambat dates to AD', () => {
    // 2083-08-12 BS is 2026-11-28 AD.
    expect(parse('NPR 200 debited on 2083-08-12 for mobile topup')?.occurredOn).toBe('2026-11-28');
  });

  it('ignores implausible dates', () => {
    expect(parse('NPR 200 debited. EMI due on 15-12-2026')?.occurredOn).toBe(TODAY);
    expect(parse('NPR 200 debited on 31-02-2026')?.occurredOn).toBe(TODAY);
    expect(parse('NPR 200 debited on 01-01-2020')?.occurredOn).toBe(TODAY);
  });

  it('keeps amounts exact in minor units', () => {
    expect(parse('NPR 0.29 debited')?.amount).toBe(29);
    expect(parse('NPR 10.500 debited')?.amount).toBe(1050);
    expect(parse('NPR 10.555 debited')).toBeNull();
    expect(parse('Rs 500 spent', 'JPY')?.amount).toBe(500);
  });

  it('returns null for messages that are not completed transactions', () => {
    for (const text of [
      '',
      'Your OTP for debit of NPR 500 is 123456',
      'Transaction of NPR 500 failed due to insufficient balance',
      'Get 20% cashback! Visit our branch today.',
      'Your account balance is NPR 5,000',
      'Rs 0 debited',
      'Hello, meet me at 5',
    ]) {
      expect(parse(text)).toBeNull();
    }
  });
});

describe('parseBankSms edge cases', () => {
  describe('amount formats', () => {
    it.each([
      ['NPR1250 debited', 125000],
      ['Rs.500/- debited from a/c', 50000],
      ['npr 500 DEBITED', 50000],
      ['Rs 1,00,00,000.50 credited', 1000000050],
      ['NPR 99.5 debited', 9950],
      ['रु 200 debited', 20000],
      ['1,250.00 NPR debited from your account', 125000],
      ['INR 75 spent on card', 7500],
    ])('%s', (text, amount) => {
      expect(parse(text)?.amount).toBe(amount);
    });

    it('takes the first transaction amount, not a later one', () => {
      expect(parse('NPR 300 debited, NPR 5 service charge applied')?.amount).toBe(30000);
    });

    it('skips "Avl Bal", "Available Balance is" and "limit" amounts in any position', () => {
      expect(parse('Avl. Bal: NPR 9,000. NPR 100 debited')?.amount).toBe(10000);
      expect(parse('Available Balance is NPR 9,000; NPR 100 debited')?.amount).toBe(10000);
      expect(parse('Avl limit Rs 50,000. Rs 1,000 spent on card XX9999')?.amount).toBe(100000);
    });

    it('returns null when the only amount is a balance', () => {
      expect(parse('A/C XX1234 credited. Avl Bal NPR 5,000')).toBeNull();
    });

    it('rejects amounts that do not fit an exact integer', () => {
      expect(parse('NPR 99999999999999999999 debited')).toBeNull();
    });
  });

  describe('debit or credit', () => {
    it.each([
      ['Rs 500 withdrawn at ATM', 'expense'],
      ['NPR 500 withdrawal from ATM', 'expense'],
      ['You spent Rs 500 at Foodmandu', 'expense'],
      ['Purchase of NPR 900 at Daraz', 'expense'],
      ['Rs 500 sent to Hari', 'expense'],
      ['Rs 500 transferred to Hari', 'expense'],
      ['Debit of NPR 500 on your card', 'expense'],
      ['NPR 500 deposited to your account', 'income'],
      ['Refund of Rs 200 processed', 'income'],
      ['Cashback of Rs 50 credited', 'income'],
      ['Your txn of Rs 500 debited on 20-11-2026 has been reversed', 'income'],
      ['Reversal of NPR 500 to your A/C', 'income'],
    ])('%s → %s', (text, type) => {
      expect(parse(text)?.type).toBe(type);
    });

    it('needs whole keywords', () => {
      // "credit card" is not "credited"; "debitcard" is not "debited".
      expect(parse('Pay your credit card bill of Rs 5,000 today')).toBeNull();
      expect(parse('Use your debitcard for Rs 100 off')).toBeNull();
    });

    it('rejects requests, failures and debits that have not happened yet', () => {
      for (const text of [
        'You have received a payment request of Rs 500 from Hari',
        'Hari has requested NPR 500 from you',
        'Rs 5,000 will be debited on 05-12-2026 for EMI',
        'NPR 500 debit declined at Daraz',
        'Txn of Rs 500 was unsuccessful',
        'Use one-time password 1234 to confirm debit of NPR 500',
        'Your verification code is 5678. Rs 1 will be credited',
      ]) {
        expect(parse(text)).toBeNull();
      }
    });

    it('does not read Nepali-language alerts yet', () => {
      expect(parse('खातामा रु 500 जम्मा भयो')).toBeNull();
    });
  });

  describe('dates', () => {
    it.each([
      ['NPR 1 debited on 2026-11-28', '2026-11-28'],
      ['NPR 1 debited on 28/11/2026', '2026-11-28'],
      ['NPR 1 debited on 28.11.2026', '2026-11-28'],
      ['NPR 1 debited on 28-11-26 14:35', '2026-11-28'],
      ['NPR 1 debited on 5-1-2026', '2026-01-05'],
      ['NPR 1 debited on 28 November 2026', '2026-11-28'],
      ['NPR 1 debited on 28-Nov-2026', '2026-11-28'],
      ['NPR 1 debited on Nov 28, 2026', '2026-11-28'],
      ['NPR 1 debited on Nov. 28 2026', '2026-11-28'],
      ['NPR 1 debited on 2083/08/12', '2026-11-28'],
      ['NPR 1 debited on 12-08-2083', '2026-11-28'],
      ['NPR 1 debited on 30-11-2026', TODAY],
    ])('%s → %s', (text, day) => {
      expect(parse(text)?.occurredOn).toBe(day);
    });

    it('accepts dates up to a year back, including across a year end', () => {
      expect(parseBankSms('NPR 1 debited on 31-12-2025', 'NPR', '2026-01-02')?.occurredOn).toBe('2025-12-31');
      expect(parse('NPR 1 debited on 29-11-2025')?.occurredOn).toBe('2025-11-29');
      expect(parse('NPR 1 debited on 28-11-2025')?.occurredOn).toBe(TODAY);
    });

    it('handles leap days', () => {
      expect(parseBankSms('NPR 1 debited on 29-02-2028', 'NPR', '2028-03-01')?.occurredOn).toBe('2028-02-29');
      expect(parseBankSms('NPR 1 debited on 29-02-2027', 'NPR', '2027-03-01')?.occurredOn).toBe('2027-03-01');
    });

    it('ignores impossible or misleading dates', () => {
      expect(parse('NPR 1 debited on 2026-13-01')?.occurredOn).toBe(TODAY);
      expect(parse('NPR 1 debited on 00-11-2026')?.occurredOn).toBe(TODAY);
      expect(parse('NPR 1 debited on 2083-13-40')?.occurredOn).toBe(TODAY);
      expect(parse('NPR 1 debited. Call 9841234567')?.occurredOn).toBe(TODAY);
      expect(parse('NPR 1 debited on 28 Foo 2026')?.occurredOn).toBe(TODAY);
    });

    it('uses the first plausible date when several appear', () => {
      expect(parse('NPR 1 debited on 27-11-2026, value date 28-11-2026')?.occurredOn).toBe('2026-11-27');
      expect(parse('NPR 1 debited. Due 01-01-2027, txn date 27-11-2026')?.occurredOn).toBe('2026-11-27');
    });
  });

  describe('account hint', () => {
    it.each([
      ['NPR 1 debited from A/C XX1234', '1234'],
      ['NPR 1 debited from A/C No. 01234567890123', '0123'],
      ['NPR 1 debited from ac ****5678', '5678'],
      ['NPR 1 debited from XXXX-4321', '4321'],
      ['NPR 1 debited from account ending 4321', '4321'],
      ['NPR 1 spent on card ending in 9999', '9999'],
      ['NPR 1 debited from Acct: 987', '987'],
      ['NPR 1 debited', null],
    ])('%s → %s', (text, hint) => {
      expect(parse(text)?.accountHint).toBe(hint);
    });
  });

  describe('counterparty', () => {
    it.each([
      ['Rs 500 paid to Ram Avl Bal Rs 2000', 'Ram'],
      ['Rs 500 debited at ATM on 28-11-2026', 'ATM'],
      ['Rs 500 paid to Big Mart Pvt. Ltd', 'Big Mart Pvt'],
      ["Rs 500 spent at McDonald's via card", "McDonald's"],
      ['NPR 500 credited to your A/C XX12 from HARI BAHADUR on 28-11-2026', 'HARI BAHADUR'],
      ['NPR 500 debited by NPR transfer', null],
      ['Rs 500 debited at 10:30', null],
      ['NPR 500 transferred to 98412345678', null],
    ])('%s → %s', (text, name) => {
      expect(parse(text)?.counterparty).toBe(name);
    });
  });

  describe('reference', () => {
    it.each([
      ['Rs 500 transferred to Hari. Ref 98765', '98765'],
      ['Refund of Rs 200 processed. Ref No: ABC123', 'ABC123'],
      ['Rs 500 paid. Txn ID: 88123456', '88123456'],
      ['Rs 500 paid. Transaction #TX9981', 'TX9981'],
      ['Rs 500 paid. Reference: NOTANID', null],
      ['Rs 500 paid', null],
    ])('%s → %s', (text, ref) => {
      expect(parse(text)?.reference).toBe(ref);
    });
  });

  it('copes with line breaks and repeated spaces', () => {
    expect(parse('Dear Customer,\n\nNPR   1,250.00\ndebited from\tA/C XX1234\non 28-11-2026')).toMatchObject({
      type: 'expense',
      amount: 125000,
      occurredOn: '2026-11-28',
      accountHint: '1234',
    });
  });

  it('is not tripped up by whitespace-only input', () => {
    expect(parse('   \n\t ')).toBeNull();
  });
});

describe('smsNote', () => {
  it('combines counterparty and reference', () => {
    const parsed = parse('Rs 100 paid to Daraz. Ref 12345');
    expect(parsed && smsNote(parsed)).toBe('Daraz (ref 12345)');
    const bare = parse('NPR 100 debited');
    expect(bare && smsNote(bare)).toBe('From bank SMS');
  });

  it('uses whichever part is present and stays within 140 characters', () => {
    const refOnly = parse('NPR 100 debited. Ref 12345');
    expect(refOnly && smsNote(refOnly)).toBe('(ref 12345)');
    const long = parse(`NPR 100 debited. Ref ${'9'.repeat(200)}`);
    expect(long && smsNote(long).length).toBe(140);
  });
});

describe('matchAccount', () => {
  const accounts = [
    { id: 1, name: 'Cash' },
    { id: 2, name: 'Nabil Bank 1234' },
    { id: 3, name: 'NIC Asia Savings' },
    { id: 4, name: 'eSewa' },
  ];

  it('matches by account digits first', () => {
    expect(matchAccount(accounts, { accountHint: '1234' }, 'A/C XX1234 debited')).toBe(2);
  });

  it('falls back to a distinctive name word', () => {
    expect(matchAccount(accounts, { accountHint: null }, 'Dear NIC ASIA customer, NPR 5 debited')).toBe(3);
    expect(matchAccount(accounts, { accountHint: '9999' }, 'received via eSewa')).toBe(4);
  });

  it('ignores case in names', () => {
    expect(matchAccount(accounts, { accountHint: null }, 'nabil: npr 5 debited')).toBe(2);
  });

  it('falls back to names when the digits match several accounts', () => {
    const twins = [
      { id: 1, name: 'Nabil 1234' },
      { id: 2, name: 'Global 1234' },
    ];
    expect(matchAccount(twins, { accountHint: '1234' }, 'GLOBAL IME: A/C XX1234 debited')).toBe(2);
    expect(matchAccount(twins, { accountHint: '1234' }, 'A/C XX1234 debited')).toBeNull();
  });

  it('returns null with no accounts', () => {
    expect(matchAccount([], { accountHint: '1234' }, 'A/C XX1234 debited')).toBeNull();
  });

  it('does not match on generic words or guess between accounts', () => {
    expect(matchAccount(accounts, { accountHint: null }, 'Cash deposited to your bank account')).toBeNull();
    expect(matchAccount(accounts, { accountHint: null }, 'Nabil to NIC transfer')).toBeNull();
  });
});
