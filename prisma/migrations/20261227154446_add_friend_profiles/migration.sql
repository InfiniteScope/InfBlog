-- AlterTable
ALTER TABLE "friend_links" ADD COLUMN "avatarData" BLOB;
ALTER TABLE "friend_links" ADD COLUMN "avatarHash" TEXT;
ALTER TABLE "friend_links" ADD COLUMN "avatarUrl" TEXT;
ALTER TABLE "friend_links" ADD COLUMN "profileBio" TEXT;
ALTER TABLE "friend_links" ADD COLUMN "profileCheckedAt" DATETIME;
