import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ExpenseCategory, ExpenseList, ExpenseRow, FinancePeriod, FinanceSummary, Paginated, PaymentRow, RemittanceDay, RemittanceRow, RevenueReport } from '@contracts/api-types';
import { api } from '../../lib/api';
import { keys } from '../../lib/queryClient';

// Finance & Reporting (server: Ngwese Fidel). Contract: docs/API.md, section "Finance".
const k = (...parts: unknown[]) => [...keys.finance, ...parts];

export function useFinanceSummary(period: FinancePeriod) {
  return useQuery({ queryKey: k('summary', period), queryFn: () => api.get<FinanceSummary>('/finance/summary', { period }), placeholderData: keepPreviousData });
}

export function useRevenue(period: FinancePeriod, groupBy: 'day' | 'route' | 'bus') {
  return useQuery({ queryKey: k('revenue', period, groupBy), queryFn: () => api.get<RevenueReport>('/finance/revenue', { period, groupBy }), placeholderData: keepPreviousData });
}

export function useExpenses(period: FinancePeriod, category: ExpenseCategory | undefined, page: number) {
  return useQuery({
    queryKey: k('expenses', period, category, page),
    queryFn: () => api.get<ExpenseList>('/finance/expenses', { period, category, page, limit: 8 }),
    placeholderData: keepPreviousData,
  });
}

export function usePayments(limit: number) {
  return useQuery({ queryKey: k('payments', limit), queryFn: () => api.get<Paginated<PaymentRow>>('/finance/payments', { page: 1, limit }), refetchInterval: 30_000 });
}

export function useRemittances() {
  return useQuery({ queryKey: k('remittances'), queryFn: () => api.get<RemittanceDay>('/finance/remittances'), refetchInterval: 60_000 });
}

// Every change can move the cards, the lists and the chart: refresh all of the Finance page
function useFinanceChange<V, R>(send: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: send, onSuccess: () => qc.invalidateQueries({ queryKey: keys.finance }) });
}

export const useRecordExpense = () =>
  useFinanceChange((e: { amount: number; description: string; incurredAt?: string }) => api.post<ExpenseRow>('/finance/expenses', e));

export const useCloseDay = () =>
  useFinanceChange(({ id, amountCounted, note }: { id: string; amountCounted: number; note?: string }) =>
    api.post<RemittanceRow>(`/finance/remittances/${id}/close`, { amountCounted, note }),
  );
