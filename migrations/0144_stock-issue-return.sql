ALTER TYPE "public"."stock_movement_kind" ADD VALUE 'issue_return';--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_direction";--> statement-breakpoint
ALTER TABLE "stock_movement" DROP CONSTRAINT "stock_movement_department";--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_direction" CHECK (case
      when "stock_movement"."kind"::text in ('receipt', 'opening', 'transfer_in', 'issue_return') then "stock_movement"."quantity_milli" > 0 and "stock_movement"."value_minor" >= 0
      when "stock_movement"."kind" in ('issue', 'transfer_out', 'waste', 'return') then "stock_movement"."quantity_milli" < 0 and "stock_movement"."value_minor" <= 0
      else "stock_movement"."quantity_milli" <> 0 and sign("stock_movement"."value_minor") in (0, sign("stock_movement"."quantity_milli"))
    end);--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_department" CHECK (("stock_movement"."kind"::text in ('issue', 'issue_return')) = ("stock_movement"."department" is not null));