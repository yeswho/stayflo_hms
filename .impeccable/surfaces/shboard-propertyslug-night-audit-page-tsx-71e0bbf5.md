---
version: 1
slug: "shboard-propertyslug-night-audit-page-tsx-71e0bbf5"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/night-audit/page.tsx"
related_targets: []
---

Night audit (/dashboard/[propertySlug]/night-audit, Unit 4.9). Operate mode, staff PMS. Who: the night auditor (or accountant, GM) at the end of the shift, desktop. Top line: "Business date" with the AD · BS date, the day's state when not open, and on the right a status sentence: how many items still need resolving or acknowledging, or that all pre-checks are clear. Then four checks in a fixed order, each a heading with its count in mono, a one-line hint saying what acknowledging means (arrivals become no-shows with the plan's fee; due-outs stay in house; house balances carry forward; gateway requests stay waiting), an "Acknowledge all n" outline button when more than one is open, and a hairline list: the item's number or payee as a link to where it is resolved, a muted detail line, a mono figure (balance, amount, "Due <date>" for late arrivals), and a ghost "Acknowledge" or a muted "Acknowledged by <name> at <time>". Empty checks say so in one muted line. Read-only once the day is auditing. Neutral monochrome; no colour except the error alert. The Start audit button and run progress arrive with Unit 4.10 on this page.

## Unit 4.10: start and the run

- **Start:** a primary "Start night audit" button sits at the right of the top line, next to the status sentence. It is disabled until nothing is outstanding. Starting closes the day, which can't be undone, so the click opens an inline, ruled confirmation row with the consequence in one sentence, "Start the audit" (focused) and "Cancel". It is not a modal.
- **Run panel:** it appears above the checks once the day's run exists. It shows:
  - the heading "Audit of <date>", with who started it and when on the right;
  - a status sentence: the step in progress with "postings are paused", where it stopped, or when it finished;
  - a hairline ordered list of the six steps, each with a mono index, the step name, and a one-line summary of what it did (no-shows and fees, nights charged, journal postings, occupancy/ADR/RevPAR, the new business date and housekeeping tasks), plus a small status word on the right.
  
  The page refreshes every 2 s while the run is going.
- **Failure:** red is used only for the failure. The step says "Stopped with an error." in the user's language, with an outline "Retry" button. The database's own message sits in a closed "Technical detail" disclosure on its own full-width line, marked `lang="en"`. It is for whoever fixes the cause and is not translated. Attempts after the first show as "· n tries".
- **After success:** the page moves to the next business date. A muted line under the header reads "The audit of <date> finished at <time>."
