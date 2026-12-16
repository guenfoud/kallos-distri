// Shapes returned by the API (server/src/services/*). Dates arrive as ISO strings.

export type Role = 'ceo' | 'superviser' | 'stocker' | 'employee';
export type Lang = 'en' | 'fr' | 'ar';
export type ThemePref = 'light' | 'dark' | 'system';

export interface UserSummary {
  id: string;
  displayName: string;
  username: string;
  role: Role;
}

export interface User extends UserSummary {
  phone: string | null;
  isActive: boolean;
  mustChangePassword: boolean;
  profileImagePath: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Preferences {
  language: Lang;
  theme: ThemePref;
  navOrder: string[];
  favorites: string[];
}

export interface LegalStatus {
  accepted: boolean;
  termsAccepted: boolean;
  privacyAccepted: boolean;
  termsVersion: string;
  privacyVersion: string;
}

export interface SessionPayload {
  user: User;
  preferences: Preferences;
  mustChangePassword: boolean;
  legal: LegalStatus;
}

export interface TokenPayload extends SessionPayload {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface Market {
  id: string;
  name: string;
  phone: string | null;
  ownerName: string | null;
  address: string | null;
  wilaya: string | null;
  municipality: string | null;
  lat: number | null;
  lng: number | null;
  createdById: string;
  responsibleEmployeeId: string | null;
  isActive: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy?: UserSummary;
  responsibleEmployee?: UserSummary | null;
  archivedBy?: UserSummary | null;
}

export interface DuplicateCandidate {
  id: string;
  name: string;
  phone: string | null;
  wilaya: string | null;
  municipality: string | null;
  isActive: boolean;
  reasons: ('name' | 'phone' | 'geo')[];
  distanceM?: number | null;
}

export interface MarketNote {
  id: string;
  marketId: string;
  authorId: string;
  content: string;
  photoPath: string | null;
  editedAt: string | null;
  createdAt: string;
  updatedAt: string;
  author: UserSummary;
  editedBy: UserSummary | null;
}

export const VISIT_RESULTS = ['order_placed', 'no_order', 'market_closed', 'owner_absent', 'owner_refused', 'other'] as const;
export type VisitResult = (typeof VISIT_RESULTS)[number];
export const VISIT_STATUSES = ['open', 'completed', 'cancelled', 'auto_closed'] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export interface Visit {
  id: string;
  employeeId: string;
  marketId: string;
  checkInAt: string;
  checkOutAt: string | null;
  result: VisitResult | null;
  status: VisitStatus;
  cancelReason: string | null;
  notes: string | null;
  lat: number | null;
  lng: number | null;
  editedAt: string | null;
  market: { id: string; name: string; wilaya: string | null; municipality: string | null };
  employee: UserSummary;
  editedBy: UserSummary | null;
}

export interface Category {
  id: string;
  name: string;
}

export interface StockInfo {
  qtyOnHand: number;
  lowStock: boolean;
  batches: { id: string; code: string | null; expiryDate: string; qtyOnHand: number }[];
}

export interface Product {
  id: string;
  name: string;
  categoryId: string | null;
  category?: Category | null;
  brand: string | null;
  description: string | null;
  imagePath: string | null;
  sizeWeight: string | null;
  countryOfOrigin: string | null;
  basePriceCentimes: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  effectivePriceCentimes?: number;
  priceSource?: 'market' | 'base';
  lowStockThreshold?: number | null;
  stock?: StockInfo;
}

export interface Batch {
  id: string;
  productId: string;
  code: string | null;
  qty: number | null;
  expiryDate: string;
  createdAt: string;
}

export interface PriceHistoryRow {
  id: string;
  productId: string;
  marketId: string | null;
  oldPriceCentimes: number | null;
  newPriceCentimes: number | null;
  createdAt: string;
  user: UserSummary;
}

export interface MarketPrice {
  id: string;
  marketId: string;
  productId: string;
  priceCentimes: number;
  updatedAt: string;
  product: { id: string; name: string; basePriceCentimes: number };
}

export const MOVEMENT_TYPES = [
  'in_manual',
  'in_production',
  'out_delivery',
  'deduction',
  'damaged',
  'missing',
  'correction',
  'return_adjustment',
  'expiry_writeoff',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];
export const POSITIVE_ONLY: MovementType[] = ['in_manual', 'in_production'];
export const NEGATIVE_ONLY: MovementType[] = ['out_delivery', 'deduction', 'damaged', 'missing', 'expiry_writeoff'];

export interface StockMovement {
  id: string;
  productId: string;
  batchId: string | null;
  qty: number;
  type: MovementType;
  reason: string | null;
  balanceAfter: number;
  orderId: string | null;
  createdAt: string;
  product: { id: string; name: string };
  batch: { id: string; code: string | null; expiryDate: string } | null;
  user: UserSummary;
}

export interface InventoryRow {
  productId: string;
  name: string;
  brand: string | null;
  category: Category | null;
  qtyOnHand: number;
  lowStockThreshold: number | null;
  lowStock: boolean;
  nearestExpiry: string | null;
}

export interface ExpiringBatch {
  id: string;
  productId: string;
  code: string | null;
  expiryDate: string;
  qtyOnHand: number;
  expired: boolean;
  product: { id: string; name: string; brand: string | null };
}

export const ORDER_STATUSES = ['submitted', 'approved', 'rejected', 'prepared', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const EDITABLE_STATUSES: OrderStatus[] = ['submitted', 'rejected'];
export const ORDER_PAYMENT_METHODS = ['cash_on_delivery', 'credit', 'partial'] as const;
export type OrderPaymentMethod = (typeof ORDER_PAYMENT_METHODS)[number];
export const DISCOUNT_TYPES = ['none', 'fixed', 'percent'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export interface OrderItem {
  id: string;
  productId: string;
  qty: number;
  unitPriceCentimes: number;
  lineTotalCentimes: number;
  priceSource: 'explicit' | 'market' | 'base';
  product: { id: string; name: string; brand: string | null; imagePath: string | null; sizeWeight: string | null };
}

export interface OrderStatusEvent {
  id: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  note: string | null;
  createdAt: string;
  actor: UserSummary;
}

export interface Order {
  id: string;
  orderNumber: string;
  marketId: string;
  employeeId: string;
  status: OrderStatus;
  paymentMethod: OrderPaymentMethod;
  discountType: DiscountType;
  discountValue: number;
  subtotalCentimes: number;
  discountCentimes: number;
  totalCentimes: number;
  notes: string | null;
  rejectionNote: string | null;
  cancelReason: string | null;
  deliveredAt: string | null;
  deliveryPhotoPath: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  market: { id: string; name: string; wilaya: string | null; municipality: string | null; phone?: string | null; isActive?: boolean };
  employee: UserSummary;
  invoice: { id: string; invoiceNumber: string; issuedAt?: string; reprintCount?: number } | null;
  items?: OrderItem[];
  statusEvents?: OrderStatusEvent[];
  _count?: { items: number };
}

export interface InvoiceSnapshot {
  version: 1;
  currency: 'DZD';
  invoiceNumber: string;
  orderNumber: string;
  issuedAt: string;
  orderDate: string;
  company: { name: string; address: string | null; phone: string | null; logoPath: string | null };
  market: {
    id: string;
    name: string;
    ownerName: string | null;
    phone: string | null;
    address: string | null;
    wilaya: string | null;
    municipality: string | null;
  };
  employee: { id: string; displayName: string };
  paymentMethod: OrderPaymentMethod;
  discountType: DiscountType;
  discountValue: number;
  notes: string | null;
  items: {
    productId: string;
    name: string;
    brand: string | null;
    sizeWeight: string | null;
    qty: number;
    unitPriceCentimes: number;
    lineTotalCentimes: number;
  }[];
  subtotalCentimes: number;
  discountCentimes: number;
  totalCentimes: number;
}

export const PAYMENT_METHODS = ['cash', 'credit_terms', 'partial'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface Payment {
  id: string;
  invoiceId: string;
  amountCentimes: number;
  method: PaymentMethod;
  note: string | null;
  userId: string;
  paidAt: string;
  createdAt: string;
  updatedAt: string;
  user: UserSummary;
  invoice: {
    id: string;
    invoiceNumber: string;
    order: { id: string; orderNumber: string; totalCentimes: number; employeeId: string; market: { id: string; name: string } };
  };
}

export interface InvoiceView {
  invoice: { id: string; orderId: string; invoiceNumber: string; issuedAt: string; reprintCount: number; snapshot: InvoiceSnapshot | null };
  order: { id: string; orderNumber: string; status: OrderStatus; version: number; totalCentimes: number };
  payments: Payment[];
  paidCentimes: number;
  balanceCentimes: number;
}

export interface PaymentAuditRow {
  id: string;
  paymentId: string;
  action: 'create' | 'correct';
  before: string | null;
  after: string | null;
  createdAt: string;
  actor: UserSummary;
}

export interface DebtRow {
  marketId: string;
  marketName: string;
  invoiceCount: number;
  totalCentimes: number;
  paidCentimes: number;
  balanceCentimes: number;
  oldestDeliveredAt: string | null;
}

interface PrintCompany {
  name: string;
  address: string | null;
  phone: string | null;
}

type PrintMarket = Pick<Market, 'id' | 'name' | 'ownerName' | 'phone' | 'address' | 'wilaya' | 'municipality'>;

/** GET /markets/:id/statement — debits = delivered invoices, credits = payments on them. */
export interface MarketStatement {
  company: PrintCompany;
  market: PrintMarket & { isActive: boolean };
  period: { from: string | null; to: string | null };
  generatedAt: string;
  openingBalanceCentimes: number;
  totalDebitCentimes: number;
  totalCreditCentimes: number;
  closingBalanceCentimes: number;
  lines: {
    date: string;
    kind: 'invoice' | 'payment';
    orderId: string;
    orderNumber: string;
    invoiceNumber: string;
    paymentId: string | null;
    method: PaymentMethod | null;
    recordedBy: string | null;
    debitCentimes: number;
    creditCentimes: number;
    balanceCentimes: number;
  }[];
  advances: { orderId: string; orderNumber: string; invoiceNumber: string; status: OrderStatus; totalCentimes: number; paidCentimes: number }[];
  advancesTotalCentimes: number;
}

/** GET /payments/:id/receipt */
export interface PaymentReceipt {
  company: PrintCompany;
  payment: { id: string; amountCentimes: number; method: PaymentMethod; note: string | null; paidAt: string; recordedBy: UserSummary };
  invoice: { id: string; invoiceNumber: string; issuedAt: string };
  order: { id: string; orderNumber: string; status: OrderStatus; totalCentimes: number };
  market: PrintMarket;
  balanceBeforeCentimes: number;
  balanceAfterCentimes: number;
  corrected: boolean;
}

export interface InvoiceBalance {
  invoiceId: string;
  invoiceNumber: string;
  orderId: string;
  orderNumber: string;
  marketId: string;
  marketName: string;
  employeeId: string;
  issuedAt: string;
  deliveredAt: string | null;
  totalCentimes: number;
  paidCentimes: number;
  balanceCentimes: number;
}

export const REPORT_TYPES = [
  'sales',
  'sales_employee',
  'sales_market',
  'top_products',
  'payments',
  'debts',
  'debt_total',
  'paid',
  'unpaid',
  'partial',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];
export const PERIODS = ['today', 'yesterday', 'week', 'month', 'year', 'all', 'custom'] as const;
export type Period = (typeof PERIODS)[number];

export interface ReportResult {
  type: ReportType;
  period: Period;
  from: string;
  to: string;
  timezone: string;
  columns: { key: string; kind: 'text' | 'money' | 'int' | 'date' }[];
  rows: Record<string, string | number | null>[];
  totals: Record<string, number>;
}

export interface AuditEvent {
  id: string;
  actorId: string | null;
  entityType: string;
  entityId: string;
  action: string;
  before: unknown;
  after: unknown;
  createdAt: string;
  actor: UserSummary | null;
}

export interface EmployeeLocation {
  id: string;
  userId: string;
  status: 'live' | 'unavailable';
  lat?: number | null;
  lng?: number | null;
  accuracy?: number | null;
  startedAt: string;
  updatedAt: string;
  stale: boolean;
  user?: UserSummary;
}

export interface CompanySettings {
  name: string;
  logoPath: string | null;
  address: string | null;
  phone: string | null;
  timezone: string;
  updatedAt: string;
}

export interface SearchResults {
  markets: { id: string; name: string; municipality: string | null; wilaya: string | null; isActive: boolean }[];
  products: { id: string; name: string; brand: string | null; imagePath: string | null }[];
  orders: { id: string; orderNumber: string; status: OrderStatus; createdAt: string; market: { id: string; name: string } }[];
  users: { id: string; username: string; displayName: string; role: Role; isActive: boolean }[];
}

export interface UploadResult {
  path: string;
  name: string;
  contentType: string;
  size: number;
}
