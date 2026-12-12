-- Finance: the detail of each cash amount a staff member takes, and the note written when a day is closed
-- AlterTable
ALTER TABLE "CashRemittance" ADD COLUMN     "note" TEXT;

-- CreateTable
CREATE TABLE "CashEntry" (
    "id" TEXT NOT NULL,
    "remittanceId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "purpose" "PaymentPurpose" NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CashEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CashEntry_remittanceId_idx" ON "CashEntry"("remittanceId");

-- CreateIndex
CREATE INDEX "CashRemittance_employeeId_day_idx" ON "CashRemittance"("employeeId", "day");

-- AddForeignKey
ALTER TABLE "CashEntry" ADD CONSTRAINT "CashEntry_remittanceId_fkey" FOREIGN KEY ("remittanceId") REFERENCES "CashRemittance"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CashEntry" ADD CONSTRAINT "CashEntry_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

