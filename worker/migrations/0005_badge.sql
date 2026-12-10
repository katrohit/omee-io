-- "Built with omee" badge on served HTML pages. On by default; owners can turn it off.
-- Anonymous (unclaimed) sites always show it regardless of this column.
ALTER TABLE sites ADD COLUMN badge INTEGER NOT NULL DEFAULT 1;
