-- CreateTable
CREATE TABLE "friend_feed_entries" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "friendId" INTEGER NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "publishedAt" DATETIME,
    CONSTRAINT "friend_feed_entries_friendId_fkey" FOREIGN KEY ("friendId") REFERENCES "friend_links" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_friend_links" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "note" TEXT,
    "topics" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "feedEnabled" BOOLEAN NOT NULL DEFAULT true,
    "feedUrl" TEXT,
    "discoveredFeedUrl" TEXT,
    "feedCheckedAt" DATETIME,
    "feedSyncedAt" DATETIME,
    "feedError" TEXT,
    "feedEtag" TEXT,
    "feedLastModified" TEXT
);
INSERT INTO "new_friend_links" ("createdAt", "id", "name", "note", "sortOrder", "updatedAt", "url") SELECT "createdAt", "id", "name", "note", "sortOrder", "updatedAt", "url" FROM "friend_links";
DROP TABLE "friend_links";
ALTER TABLE "new_friend_links" RENAME TO "friend_links";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "friend_feed_entries_friendId_publishedAt_id_idx" ON "friend_feed_entries"("friendId", "publishedAt", "id");

-- CreateIndex
CREATE INDEX "friend_feed_entries_publishedAt_id_idx" ON "friend_feed_entries"("publishedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "friend_feed_entries_friendId_key_key" ON "friend_feed_entries"("friendId", "key");
