---
version: 1
slug: "le-auth-dashboard-propertyslug-layout-tsx-c11a3efd"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/layout.tsx"
related_targets: ["src/features/dashboard/WorkspaceNav.tsx","src/features/dashboard/AppHeader.tsx"]
---

The property workspace shell (`[propertySlug]/layout.tsx`, staff UI overhaul). Operate mode, desktop first (1024–1920 px) with a phone drawer.

- **Header** (56px, Paper Field / Night Field, 1px rule under it, sticky): drawer button (below 1024), StayFlo mark, organization switcher, a 20px slash, property switcher; on the right the business date pill (calendar icon, AD · BS in `num`, hidden below 768 and shown in the drawer instead), theme menu (Light / Dark / System), language menu, user button. A skip link to `#main` appears on focus.
- **Sidebar** (240px, Sheet White / Night Sheet, 1px rule on its right, sticky under the header): groups Operations; Inventory & rates; Housekeeping & maintenance; Restaurant & kitchen; Finance & audit; Settings; Organization, each with a Label above its links. Links are 32px rows with a 16px lucide icon; the current one takes Margin Tint and medium weight; hover tints in 150ms; a link being opened shows a spinner for its icon. Only links the user may open are listed. A footer button folds it to a 56px icon rail (names as tooltips and screen-reader text), remembered in a cookie.
- **Drawer** (below 1024): the same list in a 288px left sheet titled with the property name and the business date; choosing a link closes it.
- **Content:** a column up to 1400px, 16–24px gutters; a route skeleton shows while a page loads.
- Organization pages (`(org)/layout.tsx`) render the same shell (`dashboard/Workspace.tsx`): the sidebar's property links point at the last-used property; with none, only the Organization group shows.
