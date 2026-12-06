-- Bulk invites: a list of emails often has no phone numbers
ALTER TABLE "StaffInvite" ALTER COLUMN "phone" DROP NOT NULL;
