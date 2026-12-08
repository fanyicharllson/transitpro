// Courier · Delivery data (design 3.12 to 3.14). All these endpoints work on the server today.
//   GET  /parcels/:code                 → ParcelDetail (only for the courier holding it)
//   POST /parcels/:code/cod-payment     { method, payerPhone? } → ParcelDetail
//   POST /parcels/:code/deliver         { otp, photoUrl, lat, lng } → ParcelDetail
//   POST /parcels/:code/refuse          { reason } → ParcelDetail
//   POST /uploads?purpose=delivery      raw JPEG body → { url }
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_URL, ApiError, api } from '@/lib/api';
import type { ParcelDetail, PaymentMethod, PaymentView } from '@contracts/api-types';
import { staffKeys } from './staff.queries';

export const deliveryKeys = {
  parcel: (code: string) => ['staff', 'parcels', 'detail', code] as const,
};

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // server limit (uploads.routes.ts)
const POLL_MS = 3000; // Mobile Money: the receiver approves on their phone

// The cash-on-delivery payment, if any (the parcel fee is a different payment).
export function codPayment(p: ParcelDetail): PaymentView | undefined {
  return [...p.payments].reverse().find((x) => x.purpose === 'COD_COLLECTION');
}

export function codSettled(p: ParcelDetail): boolean {
  return !p.codAmount || codPayment(p)?.status === 'SUCCEEDED';
}

// ── Queries and actions ───────────────────────────────────────────────────────

export function useParcelDetail(code: string) {
  return useQuery<ParcelDetail, ApiError>({
    queryKey: deliveryKeys.parcel(code),
    enabled: !!code,
    queryFn: () => api<ParcelDetail>(`/parcels/${encodeURIComponent(code)}`),
    // While a Mobile Money payment waits for the receiver's approval, ask again every 3 s.
    refetchInterval: (q) => (q.state.data && codPayment(q.state.data)?.status === 'PENDING' ? POLL_MS : false),
  });
}

function useParcelAction<V>(code: string, send: (v: V) => Promise<ParcelDetail>) {
  const qc = useQueryClient();
  return useMutation<ParcelDetail, ApiError, V>({
    mutationFn: send,
    onSuccess: (p) => {
      qc.setQueryData(deliveryKeys.parcel(code), p);
      qc.invalidateQueries({ queryKey: staffKeys.myParcels });
      qc.invalidateQueries({ queryKey: staffKeys.courierDay });
      qc.invalidateQueries({ queryKey: staffKeys.courierCash }); // cash on delivery taken or given back
    },
  });
}

export function useCodPayment(code: string) {
  return useParcelAction<{ method: PaymentMethod; payerPhone?: string }>(code, (body) =>
    api<ParcelDetail>(`/parcels/${encodeURIComponent(code)}/cod-payment`, { method: 'POST', body }),
  );
}

export function useDeliver(code: string) {
  return useParcelAction<{ otp: string; photoUrl: string; lat: number; lng: number }>(code, (body) =>
    api<ParcelDetail>(`/parcels/${encodeURIComponent(code)}/deliver`, { method: 'POST', body }),
  );
}

export function useRefuse(code: string) {
  return useParcelAction<{ reason: string }>(code, (body) =>
    api<ParcelDetail>(`/parcels/${encodeURIComponent(code)}/refuse`, { method: 'POST', body }),
  );
}

// The handover photo goes up as raw bytes, which api() (JSON only) cannot send. Same rules as
// api(): the httpOnly session cookie (credentials: 'include'), no token anywhere, same error shape.
export async function uploadDeliveryPhoto(uri: string): Promise<string> {
  const blob = await (await fetch(uri)).blob();
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new ApiError(413, 'TOO_LARGE', 'The photo is too big. Take it again, a little further away.');
  }
  const res = await fetch(`${API_URL}/uploads?purpose=delivery`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'image/jpeg' },
    body: blob,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = json.error ?? {};
    throw new ApiError(res.status, err.code ?? 'UNKNOWN', err.message ?? 'The photo could not be sent', err.details);
  }
  return (json.data as { url: string }).url;
}
