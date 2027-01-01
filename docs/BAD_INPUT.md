# Bad input

People, spreadsheets, scanners and other services send "TBA", a dash, 44 fillers, 31 February,
100,000 characters and odd spaces. These tests find the readers in the code and try them all, so a new
reader is checked without anybody asking.

| Test | What it tries |
| --- | --- |
| `src/lib/textReaders/textReaders.test.ts` | Every exported `clean…`, `extract…`, `is…`, `normalize…`, `parse…` and `read…` whose first argument is text and that answers at once, against `test-helpers/nastyText.ts` and made-up text |
| `src/lib/textReaders/sheetReaders.test.ts` | Every reader of a workbook: each row is imported, named as a duplicate or named as a problem |
| `src/lib/cashfree/moneyRules.test.ts` | Amounts: paise to rupees and back, what a field shows is read back |
| `convex/crm/lib/passportLines.test.ts` | The two lines at the foot of a passport: made-up holders, one character all along, one digit read wrong |
| `convex/storageFiles.test.ts` | Every file a Node action makes names its type |
| `convex/crm/lib/paymentLinkStates.test.ts` | Every status of a payment link against every order of news, and its money |

## A reader fails

- **Took junk for a value.** Answer null. Dates: `calendarDayMs` or `instantMs` in
  `convex/crm/referenceTimePolicy.ts`. Phone numbers:
  `convex/lib/phoneNumber.ts`. Amounts: `readAmount` in `src/lib/portal/paymentLinkPresentation.ts`.
- **It only tidies text** that something after it judges: add it to `TIDIES` in
  `src/lib/textReaders/readerRules.ts` with the reason.
- **It takes a key of ours apart,** such as the part of an address that opens a panel: give the whole text
  back as `key` in the answer, and look up what it names.
- **It needs more than the text:** say what else to give it in `OTHER_ARGUMENTS`, same file.
- **It threw a TypeError or RangeError, or took over 1.5 seconds:** bound the length first.
- `TAKES_JUNK` holds the old faults. It may only get shorter.
- A new workbook reader brings one small right sheet to `SHEETS` in the sheet test.

New junk met in real life goes into `test-helpers/nastyText.ts`, and every reader is tried with it.

## Repeat a failure

fast-check prints a seed: `FC_SEED=<seed> bun test <file>`. `FC_RUNS=20000` tries more. The sheet test
prints a case: `RANDOM_CASES=417-417 bun test <file>`.

## Dates west of UTC

`bun run test:west` runs every test about dates again on New York's clock, in about 9 seconds.
`bun run test` does it once at the end, and not when you name files. India's
clock and UTC hide a whole kind of fault: a day read as midnight UTC is the day before in America. It
picks the tests from the code, so a new date test joins by itself.
