-- Unit 9.5: when a channel connection went into `error`, kept by the database so every path that sets
-- the status (a check, a push, a pull) agrees. It starts when the status becomes `error` and clears when
-- it leaves; staying in `error` keeps the first time. Alerts fire 15 minutes after it.
CREATE FUNCTION channel_connection_track_error() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'error' THEN
    IF TG_OP = 'INSERT' OR OLD.status <> 'error' THEN
      NEW.error_since := now();
    ELSE
      NEW.error_since := OLD.error_since;
    END IF;
  ELSE
    NEW.error_since := NULL;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER channel_connection_error_since
  BEFORE INSERT OR UPDATE OF status ON channel_connection
  FOR EACH ROW EXECUTE FUNCTION channel_connection_track_error();
--> statement-breakpoint

-- Reservations booked through a channel before this unit get their OTA's name from the latest revision
UPDATE reservation r SET channel = latest.ota_name
FROM (
  SELECT DISTINCT ON (l.reservation_id) l.reservation_id, b.ota_name
  FROM channel_booking_room l
  JOIN channel_booking b ON b.connection_id = l.connection_id AND b.booking_id = l.booking_id AND b.ota_name IS NOT NULL
  ORDER BY l.reservation_id, b.received_at DESC
) latest
WHERE r.id = latest.reservation_id AND r.channel IS NULL;
