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
  - Footer line: "To order, call reception." (kept after 5.5 as the fallback).
- **States:**
  - **Unavailable:** one neutral centered card for every failure (unknown or replaced code, inactive room or property, no checked-in stay): "Ordering isn't available for this room". It never hints at who is staying.
  - **Empty menu:** "The menu isn't ready yet." plus the call line.
- **Privacy:** `noindex` and `referrer: no-referrer`, since the token is a bearer secret. Rendered per request, so a replaced code or a checkout takes effect at once.
- **Ordering (Unit 5.5), in the same frame:**
  - **Before verification:** an "Order to your room" card under the header asks for the last name on the booking (autocomplete `family-name`), with a full-width "Continue". Errors appear in the card: a wrong name, or "Too many tries. Please try again in N min".
  - **After verification:**
    - each dish gets an outline "Add" under its price, which becomes a 40px − qty + stepper; a chosen dish gets a one-line "Note for the kitchen";
    - "Your order" sits at the end: lines, order note, subtotal, "Service charge and taxes" (estimated), a bold "Estimated total", the line "Charged to your room when it's delivered", and a full-width "Place order";
    - a solid bottom bar ("2 items NPR 1,740.20" and "Review order") shows only while the cart is off screen.
  - **Orders:** a "Your orders" list under the header with Refresh, the KOT number in `num`, the status in guest words (Received, Being prepared, Ready, on its way, Delivered, Cancelled), the lines and the amount before taxes. An inline "Cancel this order? Yes, cancel / Keep it" appears while the order is `placed`. It refreshes every 20 s while an order is open.
  - **Colour:** only errors and sold-out marks are red.
