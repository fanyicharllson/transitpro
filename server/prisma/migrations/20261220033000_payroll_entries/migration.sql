CREATE TABLE "PayrollEntry" (
    "id" TEXT NOT NULL,
    "agencyId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayrollEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PayrollEntry_employeeId_month_key" ON "PayrollEntry"("employeeId", "month");
CREATE INDEX "PayrollEntry_agencyId_month_idx" ON "PayrollEntry"("agencyId", "month");

ALTER TABLE "PayrollEntry" ADD CONSTRAINT "PayrollEntry_agencyId_fkey"
FOREIGN KEY ("agencyId") REFERENCES "Agency"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PayrollEntry" ADD CONSTRAINT "PayrollEntry_employeeId_fkey"
FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
