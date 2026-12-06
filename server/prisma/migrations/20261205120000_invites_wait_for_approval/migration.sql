-- Invites prepared while the agency waits for verification are sent on approval
ALTER TABLE "StaffInvite" ADD COLUMN "sentAt" TIMESTAMP(3);
ALTER TABLE "StaffInvite" ALTER COLUMN "tokenHash" DROP NOT NULL;
ALTER TABLE "StaffInvite" ALTER COLUMN "expiresAt" DROP NOT NULL;
UPDATE "StaffInvite" SET "sentAt" = "createdAt" WHERE "tokenHash" IS NOT NULL;

-- The branch the person will work at
ALTER TABLE "StaffInvite" ADD CONSTRAINT "StaffInvite_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
