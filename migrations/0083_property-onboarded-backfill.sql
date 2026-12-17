-- Setup wizard (Unit 7.2): a property that already has an active room was set up by hand before the wizard
-- existed, so it counts as onboarded. One without rooms gets the wizard's "finish setting up" banner.
UPDATE property p SET onboarded_at = p.created_at
WHERE p.onboarded_at IS NULL
  AND EXISTS (SELECT 1 FROM room r WHERE r.org_id = p.org_id AND r.property_id = p.id AND r.is_active);
