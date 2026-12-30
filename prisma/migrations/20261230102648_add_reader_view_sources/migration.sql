-- Only additive columns. Preserve existing totals, IDs, likes and bookmarks in place.
BEGIN IMMEDIATE;
ALTER TABLE "post_stats" ADD COLUMN "terminalViews" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_stats" ADD COLUMN "terminalMonthViews" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_stats" ADD COLUMN "sshViews" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_stats" ADD COLUMN "sshMonthViews" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_stats" ADD COLUMN "nativeViews" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "post_stats" ADD COLUMN "nativeMonthViews" INTEGER NOT NULL DEFAULT 0;
COMMIT;
