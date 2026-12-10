---
version: 1
slug: "h-dashboard-propertyslug-reports-page-tsx-74db03b4"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/reports/page.tsx"
related_targets: []
---

Reports (/dashboard/[propertySlug]/reports, Unit 4.11). Operate mode, staff PMS. Who: GM, accountant, revenue manager, night auditor (`reports.read`), mostly on a desktop the morning after the audit, and sometimes on a phone. The URL is the state (`?report=&from=&to=`), so a view can be bookmarked and shared. The default is the last seven closed days, ending the day before the business date.

- **Report nav:** an underlined tab row with the seven reports (daily revenue, occupancy/ADR/RevPAR, arrivals and departures, in house, payments by method, tax summary, trial balance), set with `aria-current`. It scrolls sideways on a phone. Switching report keeps the range.
- **Range:** a plain GET form with native date inputs (From/To; one "As of" date for in-house and trial balance) and an outline "Show" button. On the right are outline "Export CSV" and "Export Excel" buttons. They are disabled, with a muted sentence explaining why, when file storage isn't configured. A range that is reversed or longer than a year falls back to the default, with a red alert saying why.
- **Report:** the report name, the range in mono on the right, a one-line muted hint about where the figures come from, then one hairline table on white. Money, counts and percentages are right-aligned mono with no currency symbol. Dates use the AD format; enums are translated. Totals go in a `tfoot`. In Nepali, digits are Devanagari, percentages included. On phones, secondary columns are dropped (`hidden sm:table-cell`) rather than reflowing the table: the date or key column, plus the one or two figures that answer the question, stay. Files always keep every column. Empty: one muted line in a ruled box (occupancy says no audited day yet).
- **Exports:** a hairline list, newest first, last twelve. Each row shows the report, its range in mono, the format, who asked (or "Night audit") and the row count. On the right is a muted status word ("Preparing", "Ready"; "Failed" is the only red), and a ghost "Download" with an aria-label naming the report and range. The page refreshes every 3 s while anything is preparing. Download fetches a short-lived signed link and navigates to it.
- No colour except errors; no charts in this unit.
