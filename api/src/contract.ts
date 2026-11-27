/**
 * The request and response bodies of the API, shared by the handlers in
 * api/src/handlers/, the browser scripts in src/scripts/ and the browser-test
 * fixtures in e2e/. The handlers build their responses with these types and
 * the pages read them with the same ones, so a change shows in both at type
 * check. Types only: nothing here runs.
 */

/** The role of a signed-in session. */
export type SessionRole = 'customer' | 'admin';

/** Whether a customer may sign in: the profile's `disabled` status is shown as `off`. */
export type CustomerStatus = 'active' | 'off';

/** The state of a customer's login in the customer user pool. */
export type LoginStatus = 'invited' | 'active' | 'off' | 'reset_required' | 'unknown';

/** How the file routes hand out a receipt PDF. */
export type FileDisposition = 'inline' | 'attachment';

/** A receipt as its customer sees it. */
export interface Receipt {
  /** A UUID v4 that the server made. */
  id: string;
  title: string;
  /** The receipt date, `YYYY-MM-DD`. */
  date: string;
  sizeBytes: number;
}

/** A receipt as an administrator sees it. */
export interface AdminReceipt extends Receipt {
  /** When it was uploaded, an ISO 8601 UTC timestamp. */
  uploadedAt: string;
}

/** A customer as an administrator sees it. */
export interface AdminCustomer {
  /** A UUID v4 that the server made. */
  id: string;
  companyName: string;
  contactName: string;
  /** Lowercase. */
  email: string;
  phone: string | null;
  status: CustomerStatus;
  login: LoginStatus;
}

/** `GET /api/me` for a customer session. */
export interface CustomerMeResponse {
  role: 'customer';
  customer: { companyName: string };
}

/** `GET /api/me` for an admin session. */
export interface AdminMeResponse {
  role: 'admin';
  email: string;
}

/** `GET /api/me`. */
export type MeResponse = CustomerMeResponse | AdminMeResponse;

/**
 * `POST /api/auth/logout`: the absolute URL the page goes to next, the
 * matching pool's managed-login logout with a session, the signed-out page
 * without one.
 */
export interface LogoutResponse {
  location: string;
}

/** `GET /api/receipts`: newest receipt date first, then newest upload first. */
export interface ReceiptsResponse {
  receipts: Receipt[];
}

/** `GET /api/admin/customers`. */
export interface AdminCustomersResponse {
  customers: AdminCustomer[];
}

/** The body of `POST /api/admin/customers`. */
export interface CreateCustomerRequest {
  companyName: string;
  contactName: string;
  email: string;
  /** Optional; an empty phone means none. */
  phone?: string;
}

/** `POST /api/admin/customers`, status 201. */
export interface CreateCustomerResponse {
  customer: AdminCustomer;
}

/** `GET /api/admin/customers/{customerId}`. */
export interface AdminCustomerResponse {
  customer: AdminCustomer;
  receipts: AdminReceipt[];
}

/** The body `{}` of the invitation, disable and enable routes. */
export type EmptyRequest = Record<string, never>;

/** The query of the upload route. Its body is the PDF itself, `Content-Type: application/pdf`. */
export interface UploadReceiptQuery {
  /** `YYYY-MM-DD`. */
  date: string;
  title: string;
}

/** `POST /api/admin/customers/{customerId}/receipts`, status 201. */
export interface UploadReceiptResponse {
  receipt: AdminReceipt;
}

/** The query of the two file routes. */
export interface FileQuery {
  /** Defaults to `inline`. */
  disposition?: FileDisposition;
}

/** Every error code and the status that carries it. */
export interface ErrorStatusByCode {
  bad_request: 400;
  invalid_request: 400;
  not_pdf: 400;
  too_large: 400;
  signed_out: 401;
  not_found: 404;
  conflict: 409;
  server_error: 500;
  partial_create: 500;
  upstream_error: 502;
}

export type ErrorCode = keyof ErrorStatusByCode;

/** Why a request conflicts with the stored state (status 409, code `conflict`). */
export type ConflictReason = 'email_in_use' | 'already_signed_in' | 'login_off' | 'already_saved';

/** The fields that validation checks, and that an `invalid_request` names. */
export type ValidatedField = 'companyName' | 'contactName' | 'email' | 'phone' | 'title' | 'date';

/** A field that failed validation (`fields` appears only here). */
export interface InvalidRequestError {
  code: 'invalid_request';
  message: string;
  fields: Partial<Record<ValidatedField, string>>;
}

/** A conflict, with its reason. */
export interface ConflictError {
  code: 'conflict';
  reason: ConflictReason;
  message: string;
}

/** Every other error. */
export interface PlainError {
  code: Exclude<ErrorCode, 'invalid_request' | 'conflict'>;
  message: string;
}

export type ApiError = InvalidRequestError | ConflictError | PlainError;

/** The body of every error response the functions send. */
export interface ApiErrorBody {
  error: ApiError;
}

/** The body API Gateway sends with its own 429, before any function runs. */
export interface ThrottledBody {
  message: 'Too Many Requests';
}
