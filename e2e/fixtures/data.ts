/**
 * The sample data of the browser tests: invented companies and people at
 * example.com addresses, typed with `satisfies` against the response types of
 * api/src/contract.ts, the types the handlers build their answers with. A
 * fixture that drifts from the API fails the type check (section 9.3).
 */
import type {
  AdminCustomer,
  AdminCustomerResponse,
  AdminCustomersResponse,
  AdminMeResponse,
  AdminReceipt,
  CreateCustomerRequest,
  CreateCustomerResponse,
  CustomerMeResponse,
  LogoutResponse,
  Receipt,
  ReceiptsResponse,
  UploadReceiptResponse,
} from '../../api/src/contract.ts';

/** The IDs: UUID v4, as the API makes them (section 4.1). */
export const ids = {
  alder: '0b6f3c1e-8a2d-4f5b-9c7e-1d2a3b4c5d6e',
  birch: '1c7a4d2f-9b3e-4a6c-8d8f-2e3b4c5d6e7f',
  cedar: '2d8b5e3a-ac4f-4b7d-9e9a-3f4c5d6e7f80',
  dogwood: '3e9c6f4b-bd5a-4c8e-afab-4a5d6e7f8091',
  elm: '4fad7a5c-ce6b-4d9f-80bc-5b6e7f8091a2',
  fir: '5abe8b6d-df7c-4ea0-91cd-6c7f8091a2b3',
  brakes: '6bcf9c7e-e08d-4fb1-a2de-7d8091a2b3c4',
  oil: '7cd0ad8f-f19e-40c2-b3ef-8e91a2b3c4d5',
  tires: '8de1be90-02af-41d3-84f0-9fa2b3c4d5e6',
  added: '9ef2cfa1-13b0-42e4-9501-a0b3c4d5e6f7',
} as const;

/** The signed-in customer, Alder Freight. */
export const customerMe = { role: 'customer', customer: { companyName: 'Alder Freight' } } satisfies CustomerMeResponse;

/** The signed-in administrator. */
export const adminMe = { role: 'admin', email: 'staff@example.com' } satisfies AdminMeResponse;

/** Alder Freight's receipts, newest date first as the API sorts them. One title holds markup, which shows as text. */
export const customerReceipts = [
  { id: ids.brakes, title: 'Brake service', date: '2026-03-14', sizeBytes: 312_400 },
  { id: ids.oil, title: 'Oil change <b>and</b> inspection', date: '2026-02-02', sizeBytes: 1_240_000 },
  { id: ids.tires, title: 'Tires & alignment', date: '2025-11-30', sizeBytes: 800 },
] as const satisfies readonly Receipt[];

/** How the page writes each receipt's date and size (section 6, en-US short dates; kB below a megabyte). */
export const receiptText = {
  [ids.brakes]: { date: 'Mar 14, 2026', size: '312 kB' },
  [ids.oil]: { date: 'Feb 2, 2026', size: '1.2 MB' },
  [ids.tires]: { date: 'Nov 30, 2025', size: '1 kB' },
} as const;

export const receiptsBody = { receipts: [...customerReceipts] } satisfies ReceiptsResponse;
export const noReceipts = { receipts: [] } satisfies ReceiptsResponse;

/** The same receipts as an administrator sees them. */
export const adminReceipts = customerReceipts.map((receipt, index) => ({
  ...receipt,
  uploadedAt: `2026-03-${String(20 - index).padStart(2, '0')}T15:04:05.000Z`,
})) satisfies AdminReceipt[];

/** One customer for each login state of section 6.5. */
export const customers = {
  alder: {
    id: ids.alder,
    companyName: 'Alder Freight',
    contactName: 'Avery Test',
    email: 'avery@example.com',
    phone: '(555) 010-2000',
    status: 'active',
    login: 'active',
  },
  birch: {
    id: ids.birch,
    companyName: 'Birch Haulage',
    contactName: 'Blake Test',
    email: 'blake@example.com',
    phone: null,
    status: 'active',
    login: 'invited',
  },
  cedar: {
    id: ids.cedar,
    companyName: 'Cedar Movers',
    contactName: 'Casey Test',
    email: 'casey@example.com',
    phone: '555 010 4000',
    status: 'off',
    login: 'off',
  },
  elm: {
    id: ids.elm,
    companyName: 'Elm Couriers',
    contactName: 'Emery Test',
    email: 'emery@example.com',
    phone: null,
    status: 'active',
    login: 'reset_required',
  },
  fir: {
    id: ids.fir,
    companyName: 'Fir Shuttle',
    contactName: 'Finley Test',
    email: 'finley@example.com',
    phone: null,
    status: 'active',
    login: 'unknown',
  },
} as const satisfies Record<string, AdminCustomer>;

export const customersBody = {
  customers: [customers.alder, customers.birch, customers.cedar, customers.elm, customers.fir],
} satisfies AdminCustomersResponse;
export const noCustomers = { customers: [] } satisfies AdminCustomersResponse;

/** What the administrator types to add Dogwood Lines, and what the API answers. */
export const newCustomer = {
  companyName: 'Dogwood Lines',
  contactName: 'Devon Test',
  email: 'Devon@Example.com',
  phone: '555-010-5000',
} satisfies CreateCustomerRequest;

export const created = {
  customer: {
    id: ids.dogwood,
    companyName: 'Dogwood Lines',
    contactName: 'Devon Test',
    email: 'devon@example.com',
    phone: '555-010-5000',
    status: 'active',
    login: 'invited',
  },
} satisfies CreateCustomerResponse;

/** One customer's page: the customer and its receipts. */
export function customerPage(customer: AdminCustomer, receipts: readonly AdminReceipt[] = []): AdminCustomerResponse {
  return { customer, receipts: [...receipts] };
}

/** The receipt the upload adds. */
export const uploaded = {
  receipt: { id: ids.added, title: 'Coolant flush', date: '2026-03-19', sizeBytes: 2_048, uploadedAt: '2026-03-21T10:00:00.000Z' },
} satisfies UploadReceiptResponse;

/** A small generated PDF whose text says "Test receipt" (section 9.5). */
export const testPdf = Buffer.from('%PDF-1.4\n1 0 obj << /Title (Test receipt) >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');

/** A file one byte over the 4,000,000-byte cap (section 4.3). */
export const oversizePdf = Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), Buffer.alloc(4_000_001 - 9 - 6, 0x20), Buffer.from('%%EOF\n', 'latin1')]);

/** The answer of POST /api/auth/logout; the page goes where `location` says. */
export function logoutBody(location: string): LogoutResponse {
  return { location };
}
