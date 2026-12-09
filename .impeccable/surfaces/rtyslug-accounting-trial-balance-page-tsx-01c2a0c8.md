---
version: 1
slug: "rtyslug-accounting-trial-balance-page-tsx-01c2a0c8"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/accounting/trial-balance/page.tsx"
related_targets: []
---

Trial balance (/dashboard/[propertySlug]/accounting/trial-balance, Unit 4.7). Operate mode, staff PMS. Who: an accountant or GM (accounting.read) checking the books, usually after night audit, sometimes for a past date. Top row: an "As of business date" date field with Show (a plain GET form, so the date is in the URL and the page works without JS), and on the right "Journal posted through <date>" in muted text (AD · BS for Nepal-calendar properties). When postings aren't journaled yet, a hairline note names how many and the earliest date, with a solid "Post to journal" for accounting.manage (night audit does it daily from Unit 4.10). One hairline table: Code, Account, Type (muted, hidden on phones), Debit (NPR), Credit (NPR); amounts in tabular mono without the currency symbol, each account on its net side, the other blank; a bold Total row whose two figures are always equal. On a phone the code leads the account name instead of taking a column. Neutral monochrome; the only colour is the error that should never show (totals differ).
