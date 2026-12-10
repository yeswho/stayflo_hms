---
version: 1
slug: "src-app-locale-guest-r-token-page-tsx"
primary_target: "src/app/[locale]/(guest)/r/[token]/page.tsx"
related_targets: []
---

Guest room-service menu (/[locale]/r/[token], Unit 5.3, PRD FR-20.3, ADR-026). Operate mode on a phone: a guest in their room scans the QR card and wants to see what they can order and what it costs. No account and no StayFlo branding: the hotel's name leads.

- **Who and where:** hotel guests, often foreign tourists, sometimes Nepali families. A phone held in one hand, ~360–430 px, room lighting. English by default, with Nepali one tap away.
- **Layout (single column, max 36rem):**
  - Header: hotel name (muted), "Room service" h1, "Room 204" (number in `num`).
  - Language switch at top right, a segmented "English | नेपाली" control. The current language is ink-filled and not a link. Each label is in its own language.
  - Tax note under the header: "Added to prices: Service charge 10% and VAT 13%." If charge codes differ, one line per set, naming the categories.
  - Sticky category strip, shown only with more than one category: anchor links with a hairline above and below; horizontal scroll, never wraps.
  - Category sections: h2, then a hairline list on Sheet White. Each dish row has the name (medium), a "Veg" outline tag (monochrome, no green), the description (muted), "About 20 min", and the price on the right in `num` with the currency ("NPR 450.00" / "रु. ४५०.००").
  - Nepali reads the hotel's Nepali names and descriptions when given and falls back to English. Digits are Devanagari in prices, prep time and tax rates.
  - Footer line until guest ordering arrives (Unit 5.5): "To order, call reception."
- **States:**
  - **Unavailable:** one neutral centered card for every failure (unknown or replaced code, inactive room or property, no checked-in stay): "Ordering isn't available for this room". It never hints at who is staying.
  - **Empty menu:** "The menu isn't ready yet." plus the call line.
- **Privacy:** `noindex` and `referrer: no-referrer`, since the token is a bearer secret. Rendered per request, so a replaced code or a checkout takes effect at once.
- **Unit 5.5 adds:** the cart, last-name verification and order status, in this same frame.
