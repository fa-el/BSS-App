import type { CalcResult } from "@bss/core";

// Same-origin by default (proxied to the API by next.config rewrites), so the app works from any host/IP.
export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

export class ApiRequestError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
      cache: "no-store",
    });
  } catch {
    throw new ApiRequestError(0, "NETWORK", "Tidak dapat terhubung ke server API");
  }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error;
    throw new ApiRequestError(res.status, err?.code ?? "ERROR", err?.message ?? `HTTP ${res.status}`, err?.details);
  }
  return body as T;
}

const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });

export type Status = "DRAFT" | "FINALIZED";

export interface Participant {
  id: number;
  name: string;
  isActive: boolean;
}

export interface Application {
  id: number;
  name: string;
  isActive: boolean;
  storeCount: number;
}

export interface Store {
  id: number;
  name: string;
  applicationId: number | null;
  applicationName: string | null;
  isActive: boolean;
  itemCount: number;
}

export interface StoreItem {
  id: number;
  storeId: number;
  itemName: string;
  unitPrice: number;
  isActive: boolean;
  sortOrder: number;
}

export interface StoreDetail {
  id: number;
  name: string;
  applicationId: number | null;
  applicationName: string | null;
  isActive: boolean;
  items: StoreItem[];
}

export interface TransactionListRow {
  id: number;
  transactionCode: string;
  name: string;
  transactionDate: string;
  merchant: string | null;
  storeId: number | null;
  applicationId: number | null;
  applicationName: string | null;
  status: Status;
  finalPrice: number;
  parkingAmount: number;
  totalItemAmount: number | null;
  promoParking: number | null;
  totalFinalAmount: number | null;
  participantCount: number;
}

export interface TransactionParticipant {
  id: number; // transaction_participant id
  participantId: number; // master id
  name: string;
  currentName: string;
}

export interface TransactionItem {
  id: number;
  storeItemId: number | null;
  itemName: string;
  unitPrice: number;
  sortOrder: number;
  quantities: Record<number, number>;
}

export interface TransactionDetail {
  id: number;
  transactionCode: string;
  name: string;
  transactionDate: string;
  merchant: string | null;
  notes: string | null;
  storeId: number | null;
  store: { id: number; name: string; isActive: boolean } | null;
  application: { id: number; name: string } | null;
  status: Status;
  finalPrice: number;
  parkingAmount: number;
  finalizedAt: string | null;
  participants: TransactionParticipant[];
  items: TransactionItem[];
  events: { id: number; action: string; note: string | null; createdAt: string }[];
}

export type Result = CalcResult & { source: "live" | "snapshot"; status: Status; finalizedAt: string | null };

export interface Dashboard {
  transactionCount: number;
  draftCount: number;
  finalizedCount: number;
  activeParticipantCount: number;
  totalItemAmount: number;
  totalPromo: number;
  totalPaid: number;
  recent: Pick<TransactionListRow, "id" | "transactionCode" | "name" | "transactionDate" | "merchant" | "applicationName" | "status" | "totalFinalAmount">[];
}

function qs(params: Record<string, string | number | boolean | undefined>) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : "";
}

export const api = {
  dashboard: () => request<Dashboard>("/dashboard"),

  participants: (params: { q?: string; active?: boolean } = {}) => request<Participant[]>(`/participants${qs(params)}`),
  createParticipant: (body: { name: string }) => request<Participant>("/participants", json("POST", body)),
  updateParticipant: (id: number, body: { name?: string; isActive?: boolean }) => request<Participant>(`/participants/${id}`, json("PATCH", body)),

  applications: (params: { q?: string; active?: boolean } = {}) => request<Application[]>(`/applications${qs(params)}`),
  createApplication: (body: { name: string }) => request<Application>("/applications", json("POST", body)),
  updateApplication: (id: number, body: { name?: string; isActive?: boolean }) => request<Application>(`/applications/${id}`, json("PATCH", body)),

  /** applicationId: "none" = stores without an app */
  stores: (params: { q?: string; active?: boolean; applicationId?: number | "none" } = {}) => request<Store[]>(`/stores${qs(params)}`),
  store: (id: number) => request<StoreDetail>(`/stores/${id}`),
  createStore: (body: { name: string; applicationId?: number | null; items?: { itemName: string; unitPrice: number }[] }) =>
    request<StoreDetail>("/stores", json("POST", body)),
  updateStore: (id: number, body: { name?: string; applicationId?: number | null; isActive?: boolean }) => request<StoreDetail>(`/stores/${id}`, json("PATCH", body)),
  addStoreItem: (id: number, body: { itemName: string; unitPrice: number }) => request<StoreItem>(`/stores/${id}/items`, json("POST", body)),
  updateStoreItem: (id: number, itemId: number, body: { itemName?: string; unitPrice?: number; isActive?: boolean }) =>
    request<StoreItem>(`/stores/${id}/items/${itemId}`, json("PATCH", body)),
  deleteStoreItem: (id: number, itemId: number) => request<void>(`/stores/${id}/items/${itemId}`, json("DELETE")),

  transactions: (params: { q?: string; status?: Status | ""; storeId?: number; applicationId?: number; dateFrom?: string; dateTo?: string; page?: number }) =>
    request<{ data: TransactionListRow[]; page: number; pageSize: number; total: number }>(`/transactions${qs(params)}`),
  createTransaction: (body: { storeId: number; transactionDate: string; notes?: string; participantIds?: number[]; storeItemIds?: number[] }) =>
    request<{ id: number }>("/transactions", json("POST", body)),
  transaction: (id: number) => request<TransactionDetail>(`/transactions/${id}`),
  updateTransaction: (id: number, body: Partial<{ transactionDate: string; notes: string | null }>) =>
    request(`/transactions/${id}`, json("PATCH", body)),
  deleteTransaction: (id: number) => request<void>(`/transactions/${id}`, json("DELETE")),

  addParticipants: (id: number, participantIds: number[]) =>
    request<TransactionParticipant[]>(`/transactions/${id}/participants`, json("POST", { participantIds })),
  removeParticipant: (id: number, participantId: number) => request<void>(`/transactions/${id}/participants/${participantId}`, json("DELETE")),

  /** store transactions pick from the catalog; legacy transactions (no store) use name + price */
  addItems: (id: number, body: { storeItemIds: number[] } | { itemName: string; unitPrice: number }) =>
    request<TransactionItem[]>(`/transactions/${id}/items`, json("POST", body)),
  updateItem: (id: number, itemId: number, body: { itemName?: string; unitPrice?: number }) =>
    request(`/transactions/${id}/items/${itemId}`, json("PATCH", body)),
  deleteItem: (id: number, itemId: number) => request<void>(`/transactions/${id}/items/${itemId}`, json("DELETE")),
  saveAllocations: (id: number, allocations: { transactionItemId: number; transactionParticipantId: number; quantity: number }[]) =>
    request<Result>(`/transactions/${id}/allocations`, json("PUT", { allocations })),

  savePricing: (id: number, body: { finalPrice: number; parkingAmount: number }) => request<Result>(`/transactions/${id}/pricing`, json("PUT", body)),
  calculate: (id: number, body?: { finalPrice?: number; parkingAmount?: number }) => request<Result>(`/transactions/${id}/calculate`, json("POST", body ?? {})),
  results: (id: number) => request<Result>(`/transactions/${id}/results`),
  finalize: (id: number, body: { acknowledgeIssues?: boolean; note?: string }) => request<Result>(`/transactions/${id}/finalize`, json("POST", body)),
  reopen: (id: number, reason: string) => request<TransactionDetail>(`/transactions/${id}/reopen`, json("POST", { reason })),
  exportUrl: (id: number) => `${API_URL}/transactions/${id}/export.xlsx`,
};
