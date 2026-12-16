import type {
  AccountType,
  BoardStatus,
  BookingStatus,
  CapStatus,
  DocumentType,
  FareCapEnforcement,
  Locale,
  OperatorStatus,
  PaymentMethod,
  PaymentState,
  PlatformSettings,
  Role,
  RouteStatus,
  TicketScanResult,
  TripStatus,
  UserStatus,
  VehicleStatus,
} from "./constants";
import type { ApiKeyScope, DeskPermission, Scope } from "./permissions";

// API data transfer objects (JSON shapes returned by /api/v1). Dates are ISO strings.

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface LocationLite {
  id: string;
  slug: string;
  name: string;
}

export interface LocationDTO extends LocationLite {
  isStation: boolean;
  district: string | null;
  province: string | null;
  aliases: string[];
  active: boolean;
}

/** The journeys that exist: pairs of stop ids with a RURA fare between them, either way round. */
export interface LocationConnectionsDTO {
  pairs: [string, string][];
}

export interface NotificationPrefs {
  sms: boolean;
  email: boolean;
  inApp: boolean;
}

export interface UserDTO {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  role: Role;
  status: UserStatus;
  language: Locale;
  operator: { id: string; name: string; status: OperatorStatus } | null;
  station: LocationLite | null;
  isOperatorOwner: boolean;
  notificationPrefs: NotificationPrefs;
  hasGoogle: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

/** The signed-in account, whichever of the five SRS roles it has. */
export interface AccountDTO {
  id: string;
  type: AccountType;
  role: Role;
  name: string | null;
  phone: string | null;
  email: string | null;
  /** Passengers: phone number confirmed by SMS code. Staff accounts are created verified. */
  verified: boolean;
  /** Passengers' preferred language; null for staff, who use the language picked in the app. */
  language: Locale | null;
  /** Permission scopes (SRS 2.2), also signed into the access token. */
  scopes: Scope[];
  /** Bus company of an operator admin or station desk agent. */
  company: { id: string; name: string; approved: boolean } | null;
  /** Bus park of a station desk agent, or home bus park of a field agent. */
  station: LocationLite | null;
  /** Field agents' public ID, e.g. FA-00042 (SRS 2.1). */
  agentCode: string | null;
}

/** Returned by every sign-in. The refresh token travels only in an httpOnly cookie. */
export interface AuthResponse {
  accessToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
  account: AccountDTO;
}

/** A verification code was sent by SMS. */
export interface CodeSentResponse {
  /** Masked phone number, e.g. "+250 788 ••• 456". */
  destination: string;
  /** Seconds until the code expires. */
  expiresIn: number;
  /** Seconds before another code can be requested. */
  resendIn: number;
}

export interface OtpRequestResponse {
  ok: true;
  channel: "sms" | "email";
  destination: string;
  expiresIn: number;
  /** Development only, when the console SMS/email provider is active. */
  devCode?: string;
}

export interface PublicConfigDTO {
  brand: string;
  payments: { mtn: "mock" | "live"; airtel: "mock" | "live"; cash: boolean };
  locales: Locale[];
  supportPhone: string;
  supportEmail: string;
  maxPlacesPerBooking: number;
  /** "block" rejects route prices above the RURA cap; "warn" only flags them. */
  fareCapEnforcement: FareCapEnforcement;
  /** "Continue with Google" is set up (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET). */
  googleSignIn: boolean;
}

export interface OperatorLite {
  id: string;
  name: string;
  slug: string;
}

export interface VehicleLite {
  id: string;
  plateNumber: string;
  model: string | null;
  capacity: number;
}

/** A trip on sale, as passengers search for it (SRS 4.1). */
export interface TripDTO {
  id: string;
  /** logoUrl: served by the API, null when the company has no logo (SRS 4.1). */
  company: { id: string; name: string; logoUrl: string | null };
  origin: LocationLite;
  destination: LocationLite;
  /** Waypoints, in order. */
  stops: LocationLite[];
  departureAt: string;
  arrivalAt: string | null;
  durationMinutes: number | null;
  priceRwf: number;
  plateNumber: string;
  seatsTotal: number;
  /** Free right now; seats on hold during someone's payment are not free. */
  seatsAvailable: number;
  status: TripStatus;
}

export interface PopularRouteDTO {
  origin: LocationLite;
  destination: LocationLite;
  /** null when no company gave this route a duration. */
  durationMinutes: number | null;
  fromPriceRwf: number;
  operators: number;
}

/** A ticket, with the fields of the agency's paper ticket (SRS 4.4). */
export interface TicketDTO {
  id: string;
  /** e.g. "FK-89A2B" */
  ticketCode: string;
  /** e.g. "89A2B", shown at the agency desk to collect or print the ticket. */
  validationCode: string;
  seatNumber: string;
  passengerName: string | null;
  /** Signed token for the QR code. */
  qrToken: string;
  redeemedAt: string | null;
}

export type BookingState = "pending_payment" | "confirmed" | "expired" | "cancelled";
export type PaymentRecordStatus =
  | "pending"
  | "successful"
  | "failed"
  | "cancelled"
  | "expired"
  | "refund_due"
  | "refunded";

/** A booking: seats held for 60 seconds while Mobile Money is paid, then tickets (SRS 4.2, 7.1). */
/** A booking made without an account, and the link that follows it. */
export interface GuestBookingDTO {
  booking: BookingDTO;
  token: string;
}

export interface BookingDTO {
  id: string;
  reference: string;
  status: BookingState;
  channel: "web" | "ussd" | "desk" | "agent";
  trip: {
    id: string;
    company: { id: string; name: string; logoUrl: string | null };
    origin: LocationLite;
    destination: LocationLite;
    departureAt: string;
    arrivalAt: string | null;
    plateNumber: string;
  };
  /** Seat numbers, assigned automatically (lowest free first). */
  seats: string[];
  passengerName: string | null;
  /** Masked, e.g. "+250 788 ••• 456" (SRS 8.3). */
  passengerPhone: string | null;
  priceRwf: number;
  totalRwf: number;
  /** When the seats go back on sale if payment hasn't arrived. */
  holdExpiresAt: string | null;
  payment: {
    method: "mtn" | "airtel" | "cash";
    status: PaymentRecordStatus;
    failureReason: string | null;
  } | null;
  tickets: TicketDTO[];
  createdAt: string;
  confirmedAt: string | null;
}

// ── Station desk (SRS 2.1, 3.5, 8.2) ─────────────────────────────────────────

/** An offline cash sale that found no seat when it was synced (SRS 3.5). */
export interface DeskConflictDTO {
  id: string;
  trip: { id: string; departureAt: string; origin: LocationLite; destination: LocationLite };
  seats: number;
  passengerName: string | null;
  /** Masked (SRS 8.3). */
  passengerPhone: string;
  amountRwf: number;
  /** Why the sale got no seat: the bus filled, the trip had left, or the cash taken wasn't its fare. */
  reason: "trip_full" | "trip_not_on_sale" | "amount_mismatch";
  recordedAt: string;
  resolvedAt: string | null;
  resolution: "refunded" | null;
}

export type DeskSaleResultDTO =
  | { status: "issued"; booking: BookingDTO }
  | { status: "conflict"; conflict: DeskConflictDTO };

export interface CashEntryDTO {
  id: string;
  type: "ticket_sale" | "parcel_fee" | "refund";
  amountRwf: number;
  bookingReference: string | null;
  /** A parcel fee paid in cash (SRS 6, 8.2). */
  parcelCode: string | null;
  passengerName: string | null;
  seats: string[];
  /** Sold while the desk was offline. */
  offline: boolean;
  recordedAt: string;
}

export interface DeskReconciliationDTO {
  date: string;
  expectedRwf: number;
  countedRwf: number;
  /** Counted minus expected: negative when cash is missing. */
  differenceRwf: number;
  note: string | null;
  closedAt: string;
}

/** A cashier's desk on a Kigali day: the ledger, its totals and the end-of-day count. */
export interface DeskLedgerDTO {
  date: string;
  station: LocationLite;
  entries: CashEntryDTO[];
  /** expectedRwf = tickets sold + parcel fees - refunds: the cash that should be in the drawer. */
  totals: { salesRwf: number; parcelsRwf: number; refundsRwf: number; expectedRwf: number; tickets: number };
  reconciliation: DeskReconciliationDTO | null;
  openConflicts: DeskConflictDTO[];
}

/** The operator's view of every desk of the company on a day (SRS 2.1, 2.2). */
export interface CompanyCashDTO {
  date: string;
  desks: {
    station: LocationLite;
    cashier: { id: string; name: string };
    salesRwf: number;
    parcelsRwf: number;
    refundsRwf: number;
    expectedRwf: number;
    tickets: number;
    reconciliation: DeskReconciliationDTO | null;
  }[];
  totals: {
    salesRwf: number;
    parcelsRwf: number;
    refundsRwf: number;
    expectedRwf: number;
    differenceRwf: number;
  };
}

/** FIKA's view of desk cash across companies on a day. */
export interface GlobalCashDTO {
  date: string;
  companies: {
    company: { id: string; name: string };
    salesRwf: number;
    parcelsRwf: number;
    refundsRwf: number;
    desks: number;
    desksClosed: number;
    differenceRwf: number;
  }[];
}

/** Paid bookings summed (SRS 2.1 "ticket revenue breakdowns"). */
export interface RevenueLineDTO {
  bookings: number;
  seats: number;
  grossRwf: number;
  /** FIKA's commission, charged on cash tickets too. */
  feesRwf: number;
  /** Gross minus FIKA's commission. */
  netRwf: number;
  momoRwf: number;
  cashRwf: number;
}

/** A bus company's revenue between two Kigali days, with the daily desk reconciliation. */
export interface RevenueReportDTO {
  from: string;
  to: string;
  totals: RevenueLineDTO;
  days: (RevenueLineDTO & {
    date: string;
    /** Desk cash that day: net cash taken, desks that sold, desks closed, counted and difference. */
    desk: { cashRwf: number; desks: number; desksClosed: number; countedRwf: number; differenceRwf: number };
  })[];
  routes: (RevenueLineDTO & { route: { id: string; name: string } })[];
  channels: (RevenueLineDTO & { channel: string })[];
  methods: (RevenueLineDTO & { method: string })[];
}

/** FIKA's view of every company's paid tickets (SRS 2.1 "Financial Clearinghouse"). */
export interface FinanceOverviewDTO {
  from: string;
  to: string;
  totals: RevenueLineDTO;
  days: (RevenueLineDTO & { date: string })[];
  companies: (RevenueLineDTO & { company: { id: string; name: string } })[];
  channels: (RevenueLineDTO & { channel: string })[];
  methods: (RevenueLineDTO & { method: string })[];
  openDiscrepancies: number;
  pendingRefunds: { count: number; amountRwf: number };
}

export type DiscrepancyKind =
  | "paid_not_booked"
  | "booked_not_paid"
  | "amount_mismatch"
  | "callback_conflict"
  | "unmatched_callback"
  | "stuck_pending";

/** A mismatch the automatic Mobile Money reconciliation flagged for review (SRS 8.2). */
export interface DiscrepancyDTO {
  id: string;
  kind: DiscrepancyKind;
  paymentId: string | null;
  bookingId: string | null;
  bookingReference: string | null;
  company: string | null;
  provider: string | null;
  amountRwf: number | null;
  details: Record<string, unknown> | null;
  detectedAt: string;
  resolvedAt: string | null;
  resolvedBy: string | null;
  note: string | null;
}

/** Money owed back to a passenger whose payment arrived after the seat hold (SRS 7.1). */
export interface RefundDTO {
  id: string;
  paymentId: string;
  amountRwf: number;
  reason: string | null;
  status: "pending" | "completed";
  provider: string;
  /** In full: the admin sends the money back to this number. */
  phone: string;
  bookingReference: string;
  createdAt: string;
  completedAt: string | null;
  reference: string | null;
  completedBy: string | null;
}

/** What FIKA owes a company for its paid tickets not settled yet (negative: the company owes FIKA). */
export interface PartnerBalanceDTO {
  company: { id: string; name: string };
  payments: number;
  /** Mobile Money FIKA collected for the company. */
  momoRwf: number;
  momoFeesRwf: number;
  /** Commission on the cash tickets the company sold at its desks. */
  cashFeesRwf: number;
  netRwf: number;
  since: string;
}

export interface PayoutDTO extends Omit<PartnerBalanceDTO, "since"> {
  id: string;
  coversUntil: string;
  reference: string;
  note: string | null;
  paidAt: string;
  paidBy: string;
}

export interface PayoutsDTO {
  asOf: string;
  balances: PartnerBalanceDTO[];
  history: PayoutDTO[];
}

/** API monitoring (SRS 2.1 "Real-time API monitoring"); times in milliseconds. */
export interface ApiTelemetryDTO {
  from: string;
  to: string;
  bucket: "minute" | "hour";
  totals: { requests: number; serverErrors: number; clientErrors: number; avgMs: number; p95Ms: number };
  series: { at: string; requests: number; serverErrors: number; p95Ms: number }[];
  routes: {
    method: string;
    path: string;
    requests: number;
    serverErrors: number;
    clientErrors: number;
    avgMs: number;
    p95Ms: number;
  }[];
  recentErrors: {
    at: string;
    method: string;
    path: string;
    status: number;
    ms: number;
    requestId: string | null;
  }[];
}

/** USSD session telemetry (SRS 2.1, 8.1: each answer within 1.5 s). */
export interface UssdTelemetryDTO {
  from: string;
  to: string;
  bucket: "minute" | "hour";
  totals: {
    sessions: number;
    paymentRequested: number;
    completionRate: number | null;
    avgRequests: number;
    p95SlowestMs: number;
    /** Sessions with an answer slower than 1.5 s. */
    overLimit: number;
  };
  /** "open" for sessions without an outcome (the caller hung up, or still on the line). */
  outcomes: { outcome: string; sessions: number }[];
  series: { at: string; sessions: number; paymentRequested: number }[];
  recent: {
    id: string;
    /** Masked (SRS 8.3). */
    phone: string;
    language: string;
    requests: number;
    outcome: string | null;
    slowestMs: number;
    startedAt: string;
    bookingReference: string | null;
  }[];
}

/** SMS delivery (SRS 2.1 "SMS delivery logs", 7.2). */
export interface SmsTelemetryDTO {
  from: string;
  to: string;
  byStatus: { status: string; messages: number }[];
  byPurpose: { purpose: string; messages: number; delivered: number; failed: number }[];
  /** Delivered among the messages that left the queue, or null when none did. */
  deliveryRate: number | null;
}

/** One SMS of the log. The text is never shown: it may hold a sign-in code. */
export interface SmsLogEntryDTO {
  id: string;
  /** Masked (SRS 8.3). */
  phone: string;
  purpose: string;
  language: string | null;
  status: string;
  attempts: number;
  provider: string | null;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
  bookingReference: string | null;
}

/** An entry of the hash-chained audit log (SRS 2.1, 8.2). */
export interface AuditEntryDTO {
  id: string;
  seq: number;
  at: string;
  actor: { type: string; id: string | null; name: string | null };
  action: string;
  entity: { type: string; id: string | null };
  oldData: unknown;
  newData: unknown;
  ip: string | null;
  hash: string;
  prevHash: string | null;
}

/** The result of recomputing every hash of the audit log. */
export interface AuditVerificationDTO {
  ok: boolean;
  checked: number;
  /** The first entry that doesn't match: its own hash ("hash") or its link to the previous entry ("link"). */
  brokenAt: { seq: number; id: string; at: string; reason: "hash" | "link" } | null;
}

/** The trips a driver drove or will drive (SRS 2.1 "track driver trip logs"). */
export interface DriverTripLogDTO {
  driver: { id: string; name: string; licenseNumber: string };
  from: string;
  to: string;
  summary: {
    /** Trips that have left (departed or arrived). */
    driven: number;
    cancelled: number;
    upcoming: number;
    passengersBoarded: number;
    hoursDriven: number;
  };
  trips: {
    id: string;
    departureAt: string;
    arrivalAt: string | null;
    status: TripStatus;
    origin: string;
    destination: string;
    plateNumber: string;
    seatsTotal: number;
    seatsBooked: number;
    boarded: number;
    cancelReason: string | null;
  }[];
}

/** The answer to a boarding check at the bus (SRS 2.2). */
export interface BoardingDTO {
  result: "boarded" | "already_boarded" | "invalid" | "not_your_company" | "not_paid" | "wrong_day";
  boardedAt: string | null;
  ticket: TicketCheckDTO["ticket"];
}

/** The answer to a boarding check (SRS 4.4). */
export interface TicketCheckDTO {
  result: "valid" | "already_redeemed" | "invalid" | "not_your_company" | "not_paid";
  /** True when this check marked the ticket as used. */
  redeemed: boolean;
  ticket:
    | (TicketDTO & {
        companyName: string;
        companyLogoUrl: string | null;
        origin: string;
        destination: string;
        departureAt: string;
        plateNumber: string;
        fareRwf: number;
        passengerPhone: string | null;
      })
    | null;
}

export interface NotificationDTO {
  id: string;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  readAt: string | null;
  createdAt: string;
}

export interface FileRef {
  id: string;
  type: DocumentType;
  filename: string;
  contentType: string;
  size: number;
  expiresAt: string | null;
  verified: boolean;
  uploadedAt: string;
}

export interface OperatorDTO extends OperatorLite {
  registrationNumber: string;
  contactPhone: string;
  contactEmail: string | null;
  headquarters: LocationLite | null;
  status: OperatorStatus;
  statusReason: string | null;
  createdAt: string;
  approvedAt: string | null;
  bankAccount: { bankName: string; accountName: string; accountNumberMasked: string } | null;
  parcelPricing: { enabled: boolean; perKg: number; minimum: number };
  cancellationHours: number;
  commissionRate: number;
  documents: FileRef[];
}

export interface OperatorSummaryDTO extends OperatorDTO {
  stats: {
    routes: number;
    vehicles: number;
    tripsToday: number;
    bookings30d: number;
    revenue30d: number;
    capViolations: number;
  };
}

export interface RouteDTO {
  id: string;
  operator: OperatorLite;
  origin: LocationLite;
  destination: LocationLite;
  via: LocationLite[];
  distanceKm: number | null;
  durationMinutes: number;
  priceRwf: number;
  capRwf: number | null;
  capStatus: CapStatus;
  status: RouteStatus;
  pausedReason: string | null;
  tripsPerDay: number;
  createdAt: string;
}

export interface VehicleDTO extends VehicleLite {
  status: VehicleStatus;
  documents: FileRef[];
  createdAt: string;
}

export interface ScheduleDTO {
  id: string;
  route: { id: string; origin: LocationLite; destination: LocationLite; priceRwf: number };
  vehicle: VehicleLite;
  departureTime: string;
  daysOfWeek: number[];
  active: boolean;
}

export interface ManifestBookingDTO {
  id: string;
  reference: string;
  travelerName: string;
  travelerPhone: string;
  places: number;
  totalAmount: number;
  status: BookingStatus;
  paymentStatus: PaymentState;
  paymentMethod: PaymentMethod | null;
  checkedInAt: string | null;
  createdAt: string;
  trip: {
    id: string;
    departureAt: string;
    origin: LocationLite;
    destination: LocationLite;
    plateNumber: string;
  };
}

export interface FareCapDTO {
  id: string;
  origin: LocationLite;
  destination: LocationLite;
  via: LocationLite | null;
  capRwf: number;
  distanceKm: number | null;
  effectiveFrom: string;
  source: "rura_registry" | "manual" | "import";
  corridor: string | null;
  operators: number;
  violations: number;
}

export interface CapViolationDTO {
  routeId: string;
  operator: OperatorLite;
  origin: LocationLite;
  destination: LocationLite;
  priceRwf: number;
  capRwf: number;
  status: RouteStatus;
}

export interface FareCapListDTO {
  items: FareCapDTO[];
  /** Number of caps on record (the list is filtered and capped at 300 rows). */
  total: number;
  violations: CapViolationDTO[];
}

export interface BoardItemDTO {
  tripId: string;
  departureAt: string;
  scheduledAt: string;
  origin: LocationLite;
  destination: LocationLite;
  via: LocationLite[];
  durationMinutes: number;
  operatorName: string;
  plateNumber: string;
  status: BoardStatus;
  delayMinutes: number;
}

export interface BoardDTO {
  station: LocationLite;
  date: string;
  items: BoardItemDTO[];
  remaining: number;
}

export interface CheckInResultDTO {
  result: TicketScanResult;
  booking: ManifestBookingDTO | null;
  amountDue: number;
}

export interface StationTripDTO {
  id: string;
  departureAt: string;
  scheduledAt: string;
  origin: LocationLite;
  destination: LocationLite;
  operator: OperatorLite;
  plateNumber: string;
  seatsTotal: number;
  booked: number;
  checkedIn: number;
  status: TripStatus;
  boardStatus: BoardStatus;
  delayMinutes: number;
  parcels: number;
}

export interface StationTripDetailDTO {
  trip: StationTripDTO;
  passengers: ManifestBookingDTO[];
}

export interface TrendPoint {
  label: string;
  value: number;
}

export interface OperatorDashboardDTO {
  date: string;
  bookingsToday: number;
  bookingsChange: number | null;
  revenueToday: number;
  revenueChange: number | null;
  activeVehicles: number;
  totalVehicles: number;
  parcelsInTransit: number;
  parcelsPendingPickup: number;
  upcomingDepartures: StationTripDTO[];
  recentBookings: ManifestBookingDTO[];
  capViolations: number;
}

export interface OperatorRevenueDTO {
  period: "week" | "month" | "year";
  gross: number;
  online: number;
  cash: number;
  commission: number;
  net: number;
  parcels: number;
  series: TrendPoint[];
  byRoute: { route: string; bookings: number; gross: number }[];
  payouts: PayoutDTO[];
  commissionRate: number;
  payoutCycleDays: number;
}

export interface StationDashboardDTO {
  station: LocationLite;
  date: string;
  departuresToday: number;
  passengersCheckedIn: number;
  passengersBooked: number;
  parcelsToLoad: number;
  parcelsToRelease: number;
  nextDepartures: StationTripDTO[];
}

export interface AdminDashboardDTO {
  operators: { total: number; pending: number; suspended: number };
  passengers: number;
  bookingsToday: number;
  revenueToday: number;
  commissionToday: number;
  parcelsInTransit: number;
  capViolations: number;
  pendingPayouts: number;
  series: TrendPoint[];
  recentActivity: AuditLogDTO[];
  pendingOperators: OperatorDTO[];
}

export interface AdminRevenueDTO {
  period: "week" | "month" | "year";
  gross: number;
  grossChange: number | null;
  commission: number;
  commissionChange: number | null;
  commissionRate: number;
  parcelRevenue: number;
  parcelChange: number | null;
  pendingPayouts: number;
  operatorsDueThisWeek: number;
  series: TrendPoint[];
  byOperator: { operator: OperatorLite; commission: number; gross: number }[];
  upcomingPayouts: PayoutDTO[];
}

export interface AuditLogDTO {
  id: string;
  actor: { id: string; name: string | null; role: Role } | null;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string | null;
  ip: string | null;
  createdAt: string;
}

export interface AdminUserDTO extends UserDTO {
  bookings: number;
}

export interface AdminOperatorDetailDTO {
  operator: OperatorSummaryDTO;
  routes: RouteDTO[];
  vehicles: VehicleDTO[];
  staff: UserDTO[];
}

export type SettingsDTO = PlatformSettings;

// ── Back office (SRS 2.1): bus companies, their staff, field agents, RURA caps, commission ──

/** approved and not suspended = active; not yet approved = pending. */
export type CompanyStatus = "active" | "pending" | "suspended";

export interface CompanyDTO {
  id: string;
  name: string;
  logoUrl: string | null;
  registrationNumber: string;
  /** Rwanda Revenue Authority tax number; null for agencies registered before it was asked. */
  tin: string | null;
  contactPhone: string;
  contactEmail: string | null;
  headquarters: LocationLite | null;
  status: CompanyStatus;
  suspensionReason: string | null;
  approvedAt: string | null;
  createdAt: string;
  counts: { staff: number; buses: number; routes: number };
}

/** A Transport Operator Admin or Station Desk Agent of a bus company. */
export interface StaffMemberDTO {
  id: string;
  companyId: string;
  role: "operator_admin" | "branch_manager" | "station_agent";
  name: string;
  phone: string | null;
  email: string | null;
  station: LocationLite | null;
  /**
   * Desk operators: the parts of the role they have (tickets, boarding, parcels), all of them unless
   * their agency switched some off. Null for other roles.
   */
  permissions: DeskPermission[] | null;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface CompanyDetailDTO extends CompanyDTO {
  staff: StaffMemberDTO[];
}

export interface FieldAgentDTO {
  id: string;
  agentCode: string;
  name: string;
  phone: string;
  email: string | null;
  homeStation: LocationLite | null;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

/** What an agent earns per confirmed assisted booking in a month once it reaches minBookings (SRS 2.1). */
export interface IncentiveTierDTO {
  minBookings: number;
  perBookingRwf: number;
  /** For each passenger the agent registered that month who has paid for a trip. */
  perConversionRwf: number;
}

/** A field agent's results over a period (SRS 2.1 "Agent Performance Tracking"). */
export interface AgentPerformanceDTO {
  /** Confirmed assisted bookings. */
  bookings: number;
  seats: number;
  valueRwf: number;
  /** Passengers the agent registered. */
  registrations: number;
  /** Of those, the ones who have paid for a trip. */
  conversions: number;
  /** conversions / registrations, or null without registrations. */
  conversionRate: number | null;
  /** Clock hours in which the agent used the agent portal. */
  activeHours: number;
}

export interface AgentEarningsDTO {
  /** YYYY-MM, Kigali time. */
  month: string;
  tier: IncentiveTierDTO | null;
  nextTier: IncentiveTierDTO | null;
  bookingsToNextTier: number | null;
  earnedRwf: number;
}

export interface AgentDashboardDTO {
  agent: { code: string; name: string; homeStation: LocationLite | null };
  today: AgentPerformanceDTO;
  month: AgentPerformanceDTO & { earnings: AgentEarningsDTO };
  /** The last 14 days, oldest first. */
  days: { date: string; bookings: number; registrations: number; activeHours: number }[];
}

export interface AgentLeaderboardDTO {
  month: string;
  agents: (AgentPerformanceDTO & {
    rank: number;
    agent: { id: string; code: string; name: string; active: boolean; homeStation: LocationLite | null };
    earnedRwf: number;
  })[];
  /** Acquisition per bus park: agents grouped by their home bus park (null: none set). */
  busParks: (AgentPerformanceDTO & { station: LocationLite | null; agents: number })[];
}

/** A passenger a field agent registered. */
export interface AgentPassengerDTO {
  id: string;
  name: string | null;
  /** Masked (SRS 8.3). */
  phone: string;
  registeredAt: string;
  /** Trips paid for so far. */
  bookings: number;
}

/** A RURA fare ceiling between two stops (either direction), optionally for one road (via). */
export interface RuraCapDTO {
  id: string;
  origin: LocationLite;
  destination: LocationLite;
  via: LocationLite | null;
  capRwf: number;
  distanceKm: number | null;
  /** rura = RURA registry, admin = set or changed by FIKA, test = SRS 9.1 sample. */
  source: "rura" | "admin" | "test";
  updatedAt: string;
  /** Active routes of bus companies between these stops, and how many are priced above the cap. */
  routes: number;
  routesAboveCap: number;
}

/** Platform commission on each ticket (SRS 2.1): a percentage of the fare or a flat fee. */
export interface CommissionDTO {
  model: "percent" | "flat";
  /** Percent of the fare (0 to 100) or RWF per ticket. */
  value: number;
}

export interface ApiKeyDTO {
  id: string;
  name: string;
  /** First characters of the key, to recognise it. */
  prefix: string;
  /** What the key reads (read-only): fleet, trips, reports. */
  scopes: ApiKeyScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** Returned once, when the key is issued; FIKA keeps only its hash. */
export interface IssuedApiKeyDTO extends ApiKeyDTO {
  key: string;
}

// ── Bus company operations (SRS 2.1, 4.1, 4.3) ───────────────────────────────

export interface BusDTO {
  id: string;
  /** Normalised, e.g. "RAD 123 A". */
  plateNumber: string;
  model: string | null;
  /** Seats 01 to totalSeats make up its capacity map. */
  totalSeats: number;
  status: "active" | "maintenance" | "retired";
  upcomingTrips: number;
  createdAt: string;
}

export interface DriverDTO {
  id: string;
  name: string;
  phone: string;
  licenseNumber: string;
  status: "available" | "inactive";
  upcomingTrips: number;
  createdAt: string;
}

export interface RouteStopDTO {
  location: LocationLite;
  minutesFromOrigin: number | null;
}

export interface CompanyRouteDTO {
  id: string;
  origin: LocationLite;
  destination: LocationLite;
  /** Intermediate stops (waypoints), in order. */
  stops: RouteStopDTO[];
  priceRwf: number;
  /** The RURA ceiling that applies, or null when RURA has none for these stops (SRS 4.3). */
  capRwf: number | null;
  /** Optional: null when the company didn't give one. */
  durationMinutes: number | null;
  distanceKm: number | null;
  active: boolean;
  timetables: number;
  createdAt: string;
}

export interface TimetableDTO {
  id: string;
  route: { id: string; origin: LocationLite; destination: LocationLite; priceRwf: number };
  /** Local time in Kigali, "HH:MM". */
  departureTime: string;
  /** ISO weekdays, 1 = Monday. */
  daysOfWeek: number[];
  bus: { id: string; plateNumber: string; totalSeats: number };
  driver: { id: string; name: string };
  active: boolean;
}

export interface CompanyTripDTO {
  id: string;
  route: { id: string; origin: LocationLite; destination: LocationLite };
  departureAt: string;
  arrivalAt: string | null;
  status: TripStatus;
  priceRwf: number;
  bus: { id: string; plateNumber: string };
  driver: { id: string; name: string };
  /** From a recurring timetable, or null for an express trip. */
  timetableId: string | null;
  /** Live seat occupancy (SRS 2.1). */
  seats: { total: number; booked: number; held: number; available: number };
  cancelReason: string | null;
}

// ── Parcel logistics (SRS 6) ─────────────────────────────────────────────────

export type ParcelStatusDTO = "logged" | "in_transit" | "ready_for_pickup" | "delivered";

/** A parcel as desks, operators and FIKA see it. */
export interface ParcelDTO {
  id: string;
  /** e.g. "FK-761932" */
  code: string;
  status: ParcelStatusDTO;
  company: { id: string; name: string; logoUrl: string | null };
  origin: LocationLite;
  destination: LocationLite;
  sender: { name: string; phone: string };
  receiver: { name: string; phone: string };
  description: string;
  feeRwf: number;
  paymentMethod: "cash" | "momo";
  loggedAt: string;
  loggedBy: { id: string; name: string };
  dispatchedAt: string | null;
  arrivedAt: string | null;
  deliveredAt: string | null;
  deliveredBy: { id: string; name: string } | null;
  /** Handed over while the destination desk was offline, checked against its cached manifest. */
  offlineVerifiedAt: string | null;
  /** Ready for pickup for more than 72 hours (6.2.2 C). */
  unclaimed: boolean;
  dispute: { reason: string; at: string; resolvedAt: string | null; resolution: string | null } | null;
  reprints: number;
}

export interface ParcelEventDTO {
  event: "logged" | "dispatched" | "arrived" | "delivered" | "reprinted" | "resent" | "disputed" | "resolved";
  at: string;
  actor: string;
  station: string | null;
  offline: boolean;
  details: string | null;
}

/** What the desk prints and shares: the parcel with its pickup code (6.2.1 stage 4, 6.2.2 A). */
export interface ParcelReceiptDTO {
  parcel: ParcelDTO;
  pickupCode: string;
  /** A reissued receipt, printed with a [DUPLICATE REPRINT] header. */
  duplicate: boolean;
  /** Public page with the digital receipt (6.2.1 stage 4). */
  receiptUrl: string;
  /** Text for the WhatsApp share button. */
  shareText: string;
  /** WhatsApp links with that text, to the sender's and the receiver's number. */
  whatsapp: { sender: string; receiver: string };
}

export interface ParcelDetailDTO {
  parcel: ParcelDTO;
  events: ParcelEventDTO[];
}

export interface ParcelRateDTO {
  id: string;
  label: string;
  feeRwf: number;
}

/** Station agent dashboard (6.3.3 A). */
export interface ParcelDeskSummaryDTO {
  station: LocationLite;
  today: { logged: number; handedOver: number };
  /** Parcels for this branch not yet handed over. */
  pendingPickup: number;
  /** The agent's own parcel fees today (shift balance). */
  shift: { cashRwf: number; momoRwf: number; parcels: number };
  unclaimed: ParcelDTO[];
  incoming: ParcelDTO[];
  outgoing: ParcelDTO[];
  rates: ParcelRateDTO[];
  /** The desk's cash day is closed: parcels can't be logged until tomorrow. */
  deskClosed: boolean;
}

/** The branch's parcels cached on the desk for offline handovers (6.2.2 B, 6.2.3 B). */
export interface ParcelManifestDTO {
  station: LocationLite;
  fetchedAt: string;
  parcels: {
    id: string;
    code: string;
    status: ParcelStatusDTO;
    receiverName: string;
    receiverPhone: string;
    senderName: string;
    description: string;
    origin: string;
    salt: string;
    hash: string;
  }[];
  /** Parcel IDs set aside for this desk, for parcels logged offline. */
  reservedCodes: string[];
}

export type ParcelSyncItemResultDTO =
  | { clientId: string; status: "applied"; parcel: ParcelDTO }
  | { clientId: string; status: "conflict"; reason: string; parcel: ParcelDTO | null }
  | { clientId: string; status: "rejected"; reason: string };

export interface ParcelSyncResultDTO {
  results: ParcelSyncItemResultDTO[];
}

export interface ParcelMoneyDTO {
  parcels: number;
  grossRwf: number;
  cashRwf: number;
  momoRwf: number;
}

/** Agency owner / operator dashboard (6.3.3 B). */
export interface ParcelReportDTO {
  from: string;
  to: string;
  period: "day" | "week" | "month";
  totals: ParcelMoneyDTO & { delivered: number };
  series: (ParcelMoneyDTO & { period: string })[];
  branches: (ParcelMoneyDTO & { station: LocationLite; received: number; delivered: number })[];
  agents: (ParcelMoneyDTO & { agent: { id: string; name: string }; handovers: number; reprints: number })[];
  reprints: {
    at: string;
    parcelCode: string;
    agent: string;
    action: "reprinted" | "resent";
    station: string | null;
  }[];
  exceptions: ParcelDTO[];
}

/** FIKA Super Admin dashboard (6.3.3 C). */
export interface ParcelOverviewDTO {
  from: string;
  to: string;
  totals: ParcelMoneyDTO & { agencies: number; commissionRwf: number; delivered: number };
  agencies: (ParcelMoneyDTO & {
    company: { id: string; name: string };
    commissionRwf: number;
    delivered: number;
    unclaimed: number;
    disputed: number;
  })[];
  unclaimed: ParcelDTO[];
  sync: {
    batches: number;
    parcels: number;
    handovers: number;
    conflicts: number;
    rejected: number;
    recent: {
      at: string;
      agent: string;
      company: string;
      parcels: number;
      handovers: number;
      conflicts: number;
      rejected: number;
    }[];
  };
}

/** Public tracking by parcel ID: status only (SRS 2.2 "Track Parcel Status"). */
export interface ParcelTrackingDTO {
  code: string;
  status: ParcelStatusDTO;
  company: { name: string; logoUrl: string | null };
  origin: LocationLite;
  destination: LocationLite;
  loggedAt: string;
  deliveredAt: string | null;
}

/** The digital receipt behind the shared link (6.2.1 stage 4). */
export interface ParcelPublicReceiptDTO extends ParcelTrackingDTO {
  senderName: string;
  receiverName: string;
  receiverPhone: string;
  description: string;
  feeRwf: number;
  paymentMethod: "cash" | "momo";
  /** Shown until the parcel is handed over. */
  pickupCode: string | null;
}
