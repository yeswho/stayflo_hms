---
version: 1
slug: "board-propertyslug-settings-menu-page-tsx-d3246a01"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/settings/menu/page.tsx"
related_targets: []
---

Menu settings (/dashboard/[propertySlug]/settings/menu, Unit 5.2, PRD FR-20.2). Operate mode, staff PMS. Follows the rooms settings page's direction: one calm, dense ledger, not cards per dish.

- **Who:** the GM (or org admin) builds the menu at go-live, about 3–10 categories and 20–120 items, and edits it now and then. Kitchen staff and the front office manager open the same page to mark dishes sold out, often on a tablet or phone. Front desk, accountant, night auditor and read-only staff see it read-only.
- **Layout:**
  - Title bar: "Menu" with a role-specific sentence. Editors read that prices are before service charge and VAT; the kitchen reads what the sold-out switch is for.
  - **Categories:** hairline table with name, Nepali name (`lang="ne"`, hidden on phones), active item count (mono, right) and a quiet Edit. "Add category" is an outline button.
  - **Items** (heading with active count in mono):
    - one table grouped by category under muted colgroup rows ("Mains · 2 items");
    - columns: item name (medium when it can be ordered) with "Veg", "Inactive" or "Sold out" outline badges and the Nepali name underneath; code, "Billed as" charge code and prep time (mono, hidden on phones); price (mono, right, no currency symbol); the sold-out switch ("Mark sold out" / "Back on", aria-label naming the dish); Edit;
    - on phones, when the sold-out switch shows, Edit is hidden, because editing the menu is a desktop or tablet job;
    - "Add item" is the primary button, shown only once an active category and an active food-and-beverage charge code exist. Without a code, a muted line says to add one under Accounting.
- **Side sheet (create and edit):**
  - Category: name, Nepali name, order.
  - Item: name, category, price in the property currency with the hint "before service charge and VAT", prep minutes, "Billed as" (active `fnb` codes, FOOD preselected), vegetarian checkbox, description, then a "For the Nepali menu" group (name and description in Nepali), then code and order.
  - The footer has Save and, when editing, "Switch off" / "Switch on".
  - Errors go on the field, translated from the server's reason (taken code or name, non-food code, too many decimals, switched-off category). Action errors show inside the sheet while it is open.
- **States:**
  - Empty menu: "Start with a category such as Breakfast, Mains or Drinks, then add its dishes."
  - Empty items: teaches price and prep time. Read-only empty: "A general manager sets up the menu."
  - Inactive rows are muted with a badge. Sold out is an ink outline badge, not a colour.
- **Restraint:** no colour except errors; no images in this unit (the guest menu in Unit 5.3 decides whether dishes get photos).
