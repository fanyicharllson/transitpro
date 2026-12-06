import type { Prisma } from '@prisma/client';
import { badRequest } from '../../lib/http-error';
import * as payouts from '../payouts/payouts.service';

// Owner: Sweet (Finance & Reporting).
//
// Other modules NEVER write Payment / Escrow / Expense rows themselves. They call
// these functions. That is how a sale in Booking or Parcels "posts to Finance".
// Each function takes the caller's transaction client (tx) so the payment is saved
// in the same database transaction as the ticket or parcel.
//
// holdInEscrow, releaseEscrowForParcel and refundEscrowForParcel were built by the Lead for
// the Parcels module (Nov 2026). Sweet: keep their signatures, extend them freely.

export type Tx = Prisma.TransactionClient;

// Taking money (cash or Mobile Money) is in modules/payments/payments.service.ts:
//   payments.create(tx, {...}) inside the module's transaction, then payments.start(id) after it.

// Cash on delivery: the receiver's money is held by the platform until the receiver
// confirms with the delivery code (release) or refuses the parcel (refund).
export async function holdInEscrow(
  tx: Tx,
  input: { paymentId: string; parcelId: string; amount: number; beneficiaryPhone: string },
) {
  return tx.escrow.create({ data: { ...input, status: 'HELD' } });
}

// Called by Parcels when the receiver's code is correct: the money goes to the sender.
//   paid by Mobile Money → TransitPro holds it: a transfer to the sender's number is queued (Payouts sends it)
//   paid in cash         → the cash is at the branch: the sender collects it at the counter
export async function releaseEscrowForParcel(tx: Tx, parcelId: string) {
  const escrow = await tx.escrow.findUnique({
    where: { parcelId },
    include: { payment: { select: { method: true } }, parcel: { select: { agencyId: true, senderName: true } } },
  });
  if (!escrow) return null; // no cash on delivery for this parcel
  if (escrow.status !== 'HELD') throw badRequest('The cash-on-delivery money is not held any more');
  const released = await tx.escrow.update({ where: { id: escrow.id }, data: { status: 'RELEASED', releasedAt: new Date() } });
  if (escrow.payment.method !== 'CASH') {
    await payouts.queueCodToSender(tx, {
      escrowId: escrow.id,
      agencyId: escrow.parcel.agencyId,
      amount: escrow.amount,
      phone: escrow.beneficiaryPhone,
      senderName: escrow.parcel.senderName,
    });
  }
  return released;
}

// Called by Parcels when the receiver refuses: the money goes back to the receiver
export async function refundEscrowForParcel(tx: Tx, parcelId: string) {
  const escrow = await tx.escrow.findUnique({ where: { parcelId } });
  if (!escrow || escrow.status !== 'HELD') return null;
  await tx.payment.update({ where: { id: escrow.paymentId }, data: { status: 'REFUNDED' } });
  return tx.escrow.update({ where: { id: escrow.id }, data: { status: 'REFUNDED' } });
}

// Called by Fleet (fuel, repairs) and HR (salaries), inside the caller's transaction: if the expense cannot be
// saved, the fuel fill or the repair is not saved either. The bus and the branch must belong to the same agency.
export async function recordExpense(
  tx: Tx,
  input: { agencyId: string; category: 'FUEL' | 'MAINTENANCE' | 'SALARY' | 'OTHER'; amount: number; description: string; recordedById: string; busId?: string; branchId?: string },
) {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw badRequest('An expense is a whole amount of FCFA above 0');
  const [bus, branch] = await Promise.all([
    input.busId ? tx.bus.findFirst({ where: { id: input.busId, agencyId: input.agencyId }, select: { id: true } }) : null,
    input.branchId ? tx.branch.findFirst({ where: { id: input.branchId, agencyId: input.agencyId }, select: { id: true } }) : null,
  ]);
  if (input.busId && !bus) throw badRequest('This bus is not in your agency');
  if (input.branchId && !branch) throw badRequest('This branch is not in your agency');
  return tx.expense.create({
    data: {
      agencyId: input.agencyId,
      category: input.category,
      amount: input.amount,
      description: input.description.slice(0, 300),
      recordedById: input.recordedById,
      busId: input.busId,
      branchId: input.branchId,
    },
  });
}
