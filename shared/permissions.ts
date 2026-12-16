// Permission scopes from SRS v1.0: the section 2.2 permissions matrix, plus the section 2.1
// capabilities of each role. They are signed into every access token and the API checks them on
// each request.

export const SCOPES = [
  "trips.search", // Search routes & schedules
  "bookings.self", // Book tickets (MoMo / self-service)
  "bookings.assisted", // Book tickets for walk-up passengers (field agents)
  "passengers.register", // Register passengers (assisted onboarding)
  "tickets.cash", // Issue cash tickets at the station desk
  "boarding.verify", // Boarding verification & ticket check
  "agent.metrics", // Personal agent conversion metrics
  "parcels.register", // Register parcels & weigh cargo
  "parcels.track", // Track parcel status
  "parcels.custody", // Update parcel custody stage
  "fleet.manage", // Fleet assets & driver rosters
  "staff.manage", // Station cashier accounts and permissions
  "timetables.manage", // Timetables & route tariffs
  "trips.manage", // Trips of the company, or of one branch: express trips and cancellations
  "rura.view", // View RURA price caps
  "rura.manage", // Override and verify RURA price caps
  "reconciliation.desk", // Own desk's cash reconciliation
  "reconciliation.company", // Company-wide cash reconciliation
  "reconciliation.global", // All cash reconciliation
  "companies.onboard", // Onboard, suspend and configure bus companies
  "agents.manage", // Field agent network, leaderboards and incentives
  "commission.manage", // Platform commission settings
  "apikeys.manage", // Company API keys
  "finance.clearinghouse", // Transaction volume, MoMo reconciliation, payouts
  "telemetry.view", // API, USSD and SMS telemetry
  "audit.view", // Audit logs
] as const;
export type Scope = (typeof SCOPES)[number];

/**
 * Scopes of the roles whose rights the SRS fixes. Master System Admin scopes come from the
 * admin_role_permissions table, so FIKA can add narrower admin roles later.
 */
export const ROLE_SCOPES = {
  passenger: ["trips.search", "bookings.self", "parcels.track"],
  field_agent: ["trips.search", "bookings.assisted", "passengers.register", "agent.metrics", "parcels.track"],
  station_agent: [
    "trips.search",
    "bookings.self",
    "tickets.cash",
    "boarding.verify",
    "parcels.register",
    "parcels.track",
    "parcels.custody",
    "reconciliation.desk",
  ],
  operator_admin: [
    "trips.search",
    "boarding.verify",
    // SRS 6.3.2: the agency owner has full access to parcel intake, handover and recovery.
    "parcels.register",
    "parcels.track",
    "parcels.custody",
    "fleet.manage",
    "staff.manage",
    "timetables.manage",
    "trips.manage",
    "rura.view",
    "reconciliation.company",
  ],
  // Runs one branch (bus park) of an agency: the agency owner's rights there, without the fleet,
  // routes, fares or company settings. Every list and report is narrowed to the branch.
  branch_manager: [
    "trips.search",
    "boarding.verify",
    "parcels.register",
    "parcels.track",
    "parcels.custody",
    "staff.manage",
    "trips.manage",
    "reconciliation.company",
  ],
} as const satisfies Record<string, readonly Scope[]>;

export function isScope(value: unknown): value is Scope {
  return typeof value === "string" && (SCOPES as readonly string[]).includes(value);
}

/**
 * The parts of the desk operator's role an agency can switch off for one person (SRS 2.1 "manage
 * internal station cashier permissions"): each name stands for the scopes it removes when off.
 * Searching trips, tracking parcels and the person's own cash ledger always stay.
 */
export const DESK_PERMISSIONS = {
  tickets: ["tickets.cash", "bookings.self"],
  boarding: ["boarding.verify"],
  parcels: ["parcels.register", "parcels.custody"],
} as const satisfies Record<string, readonly Scope[]>;
export type DeskPermission = keyof typeof DESK_PERMISSIONS;
export const DESK_PERMISSION_NAMES = Object.keys(DESK_PERMISSIONS) as DeskPermission[];

/** A desk operator's scopes: the role's, less those of the parts switched off (null: none are). */
export function deskOperatorScopes(granted: readonly DeskPermission[] | null): Scope[] {
  if (!granted) return [...ROLE_SCOPES.station_agent];
  const removed = new Set<Scope>(
    DESK_PERMISSION_NAMES.filter((name) => !granted.includes(name)).flatMap((name) => DESK_PERMISSIONS[name]),
  );
  return ROLE_SCOPES.station_agent.filter((scope) => !removed.has(scope));
}

/**
 * What a company API key can read (SRS 2.1 "issue company API keys"), and the scopes behind each.
 * Keys are read-only: the routes that accept them (/partner) only read.
 */
export const API_KEY_SCOPES = {
  fleet: ["fleet.manage"], // buses and drivers
  trips: ["timetables.manage", "trips.manage"], // routes, timetables, trips with seat occupancy
  reports: ["reconciliation.company"], // revenue reports
} as const satisfies Record<string, readonly Scope[]>;
export type ApiKeyScope = keyof typeof API_KEY_SCOPES;
export const API_KEY_SCOPE_NAMES = Object.keys(API_KEY_SCOPES) as ApiKeyScope[];
