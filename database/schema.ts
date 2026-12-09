/**
 * BonaBlock database schema (Drizzle ORM, PostgreSQL dialect).
 *
 * Runs unchanged on Postgres (`DATABASE_URL`) and on PGlite (local
 * development and tests). Rows parse with the shared schemas in `@/shared`:
 * timestamps are stored as ISO-8601 UTC text so both drivers return exactly
 * the wire format; receipts and commitment documents are stored as JSON.
 *
 * `case_events` is append-only: the application never updates or deletes a
 * row except to attach the ledger receipt once the write is anchored.
 */
import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  BlockchainReceipt,
  CaseEventType,
  ClaimOutcome,
  CommitmentDocument,
  EvidenceKind,
  MatchOutcome,
  MatchReason,
  OrderLine,
  ReceiptLine,
  ReportCategory,
  ReportStatus,
  UserRole,
} from "../src/shared";

const receipt = () => jsonb("receipt").$type<BlockchainReceipt | null>();

/**
 * How a problem affects the learners, as the reporter answered it. Every
 * answer is optional. Not part of the report's commitment document: it is
 * context for funders, not evidence.
 */
export type LearnerImpact = {
  /** How many learners cannot use the thing that is broken. */
  learners?: number;
  /** Since when, in the reporter's own words ("About 3 weeks"). */
  since?: string;
  /** What learners do instead. */
  instead?: string[];
  /** Is anyone in danger right now? */
  danger?: "yes" | "unhealthy" | "no";
};
/** ISO-8601 UTC text, set by the application. */
const isoNow = () => text("created_at").notNull();

/* --------------------------------- Schools --------------------------------- */

export const institutions = pgTable(
  "institutions",
  {
    id: uuid("id").primaryKey(),
    /** URL-friendly id kept so links written against the fixtures still resolve. */
    slug: text("slug").notNull(),
    kind: text("kind").notNull().default("school"),
    name: text("name").notNull(),
    province: text("province").notNull(),
    district: text("district").notNull(),
    town: text("town").notNull(),
    externalRef: text("external_ref"),
    phase: text("phase")
      .notNull()
      .$type<"primary" | "secondary" | "combined" | "special">(),
    learnerCount: integer("learner_count"),
    participation: text("participation")
      .notNull()
      .$type<"participating" | "invited">()
      .default("invited"),
    participatingSince: text("participating_since"),
    about: text("about").notNull().default(""),
    /**
     * A made-up school used by the walk-through. Test accounts work only on
     * sample schools' repairs and real accounts only on real schools'.
     */
    sample: boolean("sample").notNull().default(false),
    createdAt: isoNow(),
  },
  (t) => [
    uniqueIndex("institutions_slug_idx").on(t.slug),
    index("institutions_list_idx").on(t.participation, t.name),
    // One real school per EMIS number, with or without its leading zeros.
    uniqueIndex("institutions_emis_idx")
      .on(sql`ltrim(${t.externalRef}, '0')`)
      .where(sql`not ${t.sample} and ${t.externalRef} is not null`),
  ],
);

/* ---------------------------------- Users ---------------------------------- */

/* ------------------------------- Organisations ------------------------------ */

export const ORGANISATION_KINDS = ["funder", "contractor", "reviewer"] as const;
export type OrganisationKind = (typeof ORGANISATION_KINDS)[number];

/**
 * A funder, contractor or reviewer organisation. Schools are institutions.
 * Membership is recorded on the user; it grants no access to a repair by
 * itself (that is the seat on the repair).
 */
export const organisations = pgTable(
  "organisations",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull().$type<OrganisationKind>(),
    name: text("name").notNull(),
    createdBy: uuid("created_by"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("organisations_kind_name_idx").on(t.kind, t.name)],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().$type<UserRole>(),
    institutionId: uuid("institution_id").references(() => institutions.id),
    /** Real name. Shown only to the user, school administrators and reviewers. */
    displayName: text("display_name").notNull(),
    /** What the public sees, e.g. "Reporter R-7F3A". */
    publicLabel: text("public_label").notNull(),
    /**
     * Supplier accounts only: the registration reference a buyer names on a
     * work order, and the trading name shown to procurement staff. Null for
     * every other role. Never part of a public response.
     */
    supplierRef: text("supplier_ref"),
    supplierName: text("supplier_name"),
    /**
     * Runs the platform: invites people, suspends accounts, makes reset links.
     * It is a flag beside the role, so an operator still cannot fund, claim or
     * verify unless their role allows it.
     */
    operator: boolean("operator").notNull().default(false),
    /** Set when an operator suspends the account. A suspended account cannot sign in. */
    suspendedAt: text("suspended_at"),
    /** Wrong passwords in a row. Five lock the account for 15 minutes. */
    failedSignIns: integer("failed_sign_ins").notNull().default(0),
    lockedUntil: text("locked_until"),
    /**
     * Part of every session cookie. Raising it signs the account out
     * everywhere: after a password reset, a suspension, or on request.
     */
    sessionVersion: integer("session_version").notNull().default(0),
    /**
     * When an operator approved the account. An account invited by an operator
     * is approved as it is made; one invited by a school or an organisation's
     * admin waits (null) and cannot work on a repair until an operator approves.
     */
    approvedAt: text("approved_at"),
    /** The funder, contractor or reviewer organisation the person belongs to. */
    organisationId: uuid("organisation_id").references(() => organisations.id),
    /** May invite colleagues into their own organisation and see its members. */
    orgAdmin: boolean("org_admin").notNull().default(false),
    createdAt: isoNow(),
  },
  (t) => [
    uniqueIndex("users_email_idx").on(t.email),
    uniqueIndex("users_supplier_ref_idx").on(t.supplierRef),
  ],
);

/* --------------------------------- Reports --------------------------------- */

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey(),
    reference: text("reference").notNull(),
    institutionId: uuid("institution_id")
      .notNull()
      .references(() => institutions.id),
    category: text("category").notNull().$type<ReportCategory>(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    location: text("location").notNull().default(""),
    /** Optional answers about the learners; see `LearnerImpact`. */
    impact: jsonb("impact").$type<LearnerImpact | null>(),
    status: text("status").notNull().$type<ReportStatus>(),
    endorsementCount: integer("endorsement_count").notNull().default(0),
    hasInterimProtection: boolean("has_interim_protection").notNull().default(false),
    /** Null when submitted anonymously: the reporter is simply not stored. */
    reporterId: uuid("reporter_id").references(() => users.id),
    commitment: text("commitment").notNull(),
    receipt: receipt(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("reports_reference_idx").on(t.reference),
    index("reports_institution_idx").on(t.institutionId),
    index("reports_updated_idx").on(t.updatedAt),
    index("reports_affected_idx").on(t.endorsementCount, t.updatedAt),
  ],
);

/* ------------------------------- Case events ------------------------------- */

export const caseEvents = pgTable(
  "case_events",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    sequence: integer("sequence").notNull(),
    type: text("type").notNull().$type<CaseEventType>(),
    actorId: uuid("actor_id").references(() => users.id),
    actorRole: text("actor_role").notNull().$type<UserRole>(),
    occurredAt: text("occurred_at").notNull(),
    subjectId: uuid("subject_id"),
    anchoredValue: text("anchored_value"),
    statusTo: text("status_to").$type<"in_progress" | "rejected" | null>(),
    reason: text("reason"),
    /** Human-readable note shown in the timeline (never written on-chain). */
    note: text("note").notNull().default(""),
    receipt: receipt(),
  },
  (t) => [uniqueIndex("case_events_report_sequence_idx").on(t.reportId, t.sequence)],
);

/* --------------------------------- Evidence -------------------------------- */

/** What a file is on a repair. */
export const EVIDENCE_DOCUMENTS = [
  "problem",
  "quotation",
  "delivery",
  "progress",
  "completion",
  "inspection",
  "payment_document",
] as const;
export type EvidenceDocument = (typeof EVIDENCE_DOCUMENTS)[number];

export const evidenceCommitments = pgTable(
  "evidence_commitments",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    /** 1-based position in the report's evidence history. */
    version: integer("version").notNull(),
    algorithm: text("algorithm").notNull().default("sha256"),
    digest: text("digest").notNull(),
    kind: text("kind").notNull().$type<EvidenceKind>(),
    /** Frontend purpose (problem, progress, repair_claim, review). */
    purpose: text("purpose").notNull(),
    /** What the file is on a repair. Null on files added before repairs had documents. */
    document: text("document").$type<EvidenceDocument>(),
    /** The check it belongs to: 0 (materials on site) or 1 (work done). Null = the whole job. */
    milestone: integer("milestone"),
    /** The earlier file this one corrects. The earlier file is kept. */
    replacesId: uuid("replaces_id"),
    sizeBytes: integer("size_bytes").notNull(),
    mediaType: text("media_type").notNull(),
    uploadedBy: uuid("uploaded_by").references(() => users.id),
    uploadedByRole: text("uploaded_by_role").notNull().$type<UserRole>(),
    /** Private storage key. Never returned by the API. */
    storageKey: text("storage_key").notNull(),
    createdAt: text("created_at").notNull(),
    receipt: receipt(),
  },
  (t) => [
    uniqueIndex("evidence_report_digest_idx").on(t.reportId, t.digest),
    index("evidence_digest_idx").on(t.digest),
  ],
);

/* ------------------------------- Endorsements ------------------------------ */

export const endorsements = pgTable(
  "endorsements",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("endorsements_report_user_idx").on(t.reportId, t.userId)],
);

/* ----------------------- Protection, claims and reviews -------------------- */

export const interimProtections = pgTable("interim_protections", {
  id: uuid("id").primaryKey(),
  reportId: uuid("report_id")
    .notNull()
    .references(() => reports.id),
  measure: text("measure").notNull(),
  recordedBy: uuid("recorded_by")
    .notNull()
    .references(() => users.id),
  createdAt: text("created_at").notNull(),
  commitment: text("commitment").notNull(),
  receipt: receipt(),
});

export const repairClaims = pgTable("repair_claims", {
  id: uuid("id").primaryKey(),
  reportId: uuid("report_id")
    .notNull()
    .references(() => reports.id),
  index: integer("index").notNull(),
  summary: text("summary").notNull(),
  claimedBy: uuid("claimed_by")
    .notNull()
    .references(() => users.id),
  outcome: text("outcome").notNull().$type<ClaimOutcome>().default("pending"),
  createdAt: text("created_at").notNull(),
  commitment: text("commitment").notNull(),
  receipt: receipt(),
});

export const independentReviews = pgTable("independent_reviews", {
  id: uuid("id").primaryKey(),
  reportId: uuid("report_id")
    .notNull()
    .references(() => reports.id),
  claimId: uuid("claim_id")
    .notNull()
    .references(() => repairClaims.id),
  reviewerId: uuid("reviewer_id")
    .notNull()
    .references(() => users.id),
  outcome: text("outcome").notNull().$type<"verified" | "disputed">(),
  findings: text("findings").notNull(),
  evidenceIds: jsonb("evidence_ids").notNull().$type<string[]>().default([]),
  createdAt: text("created_at").notNull(),
  commitment: text("commitment").notNull(),
  receipt: receipt(),
});

/* --------------------------- Commitment documents -------------------------- */

/** The salted JSON each on-chain commitment hashes. Keyed by the record it belongs to. */
export const commitmentDocuments = pgTable("commitment_documents", {
  recordId: uuid("record_id").primaryKey(),
  reportId: uuid("report_id")
    .notNull()
    .references(() => reports.id),
  type: text("type").notNull().$type<CommitmentDocument["type"]>(),
  commitment: text("commitment").notNull(),
  document: jsonb("document").notNull().$type<CommitmentDocument>(),
  createdAt: text("created_at").notNull(),
});

/* -------------------------------- Procurement ------------------------------ */

/*
 * The procurement trail of a report. These tables hold amounts, supplier
 * names and people: only the signed-in procurement routes read them. The
 * public issue views are built from `case_events` alone.
 */

/** One work order per report (for now). The scope and lines live in its versions. */
export const workOrders = pgTable(
  "work_orders",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    institutionId: uuid("institution_id")
      .notNull()
      .references(() => institutions.id),
    /** The buyer who approved version 1. */
    buyerId: uuid("buyer_id")
      .notNull()
      .references(() => users.id),
    /** The supplier account the order is bound to. */
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => users.id),
    supplierName: text("supplier_name").notNull(),
    supplierRef: text("supplier_ref").notNull(),
    currentVersion: integer("current_version").notNull(),
    /** The version the supplier acknowledged; null until the first acknowledgement. */
    acknowledgedVersion: integer("acknowledged_version"),
    acknowledgedBy: uuid("acknowledged_by").references(() => users.id),
    acknowledgedAt: text("acknowledged_at"),
    createdAt: isoNow(),
  },
  (t) => [
    uniqueIndex("work_orders_report_idx").on(t.reportId),
    index("work_orders_supplier_idx").on(t.supplierId),
  ],
);

/** One approved version of a work order. Its id is the record id of its commitment document. */
export const workOrderVersions = pgTable(
  "work_order_versions",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => workOrders.id),
    /** 1-based. */
    version: integer("version").notNull(),
    /** Scope of work, in words. */
    scope: text("scope").notNull(),
    lines: jsonb("lines").notNull().$type<OrderLine[]>(),
    totalCents: integer("total_cents").notNull(),
    approvedBy: uuid("approved_by")
      .notNull()
      .references(() => users.id),
    commitment: text("commitment").notNull(),
    createdAt: isoNow(),
  },
  (t) => [uniqueIndex("work_order_versions_order_version_idx").on(t.orderId, t.version)],
);

export const invoices = pgTable(
  "invoices",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => workOrders.id),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    /** The order version the supplier invoiced against. */
    orderVersion: integer("order_version").notNull(),
    invoiceNumber: text("invoice_number").notNull(),
    supplierRef: text("supplier_ref").notNull(),
    lines: jsonb("lines").notNull().$type<OrderLine[]>(),
    /** The total as stated on the invoice; the match engine checks it. */
    statedTotalCents: integer("stated_total_cents").notNull(),
    submittedBy: uuid("submitted_by")
      .notNull()
      .references(() => users.id),
    aiDrafted: boolean("ai_drafted").notNull().default(false),
    /** SHA-256 of the pasted text an AI draft was read from. The text itself is not kept. */
    sourceTextDigest: text("source_text_digest"),
    commitment: text("commitment").notNull(),
    createdAt: isoNow(),
  },
  (t) => [index("invoices_order_idx").on(t.orderId)],
);

export const goodsReceipts = pgTable(
  "goods_receipts",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => workOrders.id),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    orderVersion: integer("order_version").notNull(),
    lines: jsonb("lines").notNull().$type<ReceiptLine[]>(),
    evidenceDigests: jsonb("evidence_digests").notNull().$type<string[]>().default([]),
    receivedBy: uuid("received_by")
      .notNull()
      .references(() => users.id),
    commitment: text("commitment").notNull(),
    createdAt: isoNow(),
  },
  (t) => [index("goods_receipts_order_idx").on(t.orderId)],
);

/** One run of the rule engine over an invoice. Written by code only. */
export const matchResults = pgTable(
  "match_results",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => workOrders.id),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => invoices.id),
    /** The latest goods receipt the run saw; null when there was none. */
    receiptId: uuid("receipt_id").references(() => goodsReceipts.id),
    /** The order version that was current when the engine ran. */
    orderVersion: integer("order_version").notNull(),
    outcome: text("outcome").notNull().$type<MatchOutcome>(),
    reasons: jsonb("reasons").notNull().$type<MatchReason[]>(),
    /** SHA-256 of the canonical JSON of exactly what the engine was given. */
    inputsDigest: text("inputs_digest").notNull(),
    engineVersion: text("engine_version").notNull(),
    commitment: text("commitment").notNull(),
    createdAt: isoNow(),
  },
  (t) => [index("match_results_invoice_idx").on(t.invoiceId)],
);

/** The release instruction for an order. At most one per order. It moves no money. */
export const releaseInstructions = pgTable(
  "release_instructions",
  {
    id: uuid("id").primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => workOrders.id),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    matchId: uuid("match_id")
      .notNull()
      .references(() => matchResults.id),
    reviewId: uuid("review_id")
      .notNull()
      .references(() => independentReviews.id),
    authorisedBy: uuid("authorised_by")
      .notNull()
      .references(() => users.id),
    commitment: text("commitment").notNull(),
    createdAt: isoNow(),
  },
  (t) => [uniqueIndex("release_instructions_order_idx").on(t.orderId)],
);

/* -------------------------------- Ledger jobs ------------------------------ */

export type LedgerOperation =
  | "registerReport"
  | "registerEvidence"
  | "acknowledgeReport"
  | "recordInterimProtection"
  | "claimRepair"
  | "verifyRepair"
  | "disputeRepair"
  /* Finance writes. Payload: the matching `LedgerPort` input, every value a string. */
  | "approve_work_order"
  | "acknowledge_work_order"
  | "submit_invoice"
  | "record_goods_receipt"
  | "record_match_result"
  | "open_payment_dispute"
  | "close_payment_dispute"
  | "authorise_release";

/** Which record receives the receipt besides the case event (`event` = the event only). */
export type LedgerTargetKind =
  "report" | "evidence" | "protection" | "claim" | "review" | "event";

/**
 * A ledger write that could not be sent (RPC down, ledger not configured).
 * Replayed in creation order by `POST /api/ledger/retry`. The payload holds
 * only what the `LedgerPort` call takes: UUIDs and 0x digests.
 */
export const ledgerJobs = pgTable(
  "ledger_jobs",
  {
    id: uuid("id").primaryKey(),
    /** Creation order; jobs are replayed in this order so a report is registered before its evidence. */
    position: serial("position").notNull(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    operation: text("operation").notNull().$type<LedgerOperation>(),
    payload: jsonb("payload").notNull().$type<Record<string, string>>(),
    targetKind: text("target_kind").notNull().$type<LedgerTargetKind>(),
    targetId: uuid("target_id").notNull(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => caseEvents.id),
    status: text("status").notNull().$type<"pending" | "failed" | "done" | "rejected">(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [index("ledger_jobs_status_idx").on(t.status)],
);

/* ----------------------------- Solana escrows ------------------------------ */

/** One Solana transaction sent for an escrow. Public: signatures only. */
export type EscrowTxRecord = {
  step:
    | "create"
    | "cash_in"
    | "fund"
    | "activate"
    | "claim"
    | "verify"
    | "release"
    | "refund"
    | "sweep"
    | "reassign_reviewer"
    /** The school froze a signed check. */
    | "dispute"
    /** A dispute decided: that check went back to the funder. */
    | "resolve_refund"
    /** A dispute decided: that check went back to the reviewer. */
    | "resolve_recheck";
  /** Tranche index for claim / verify / release / refund. */
  index?: 0 | 1;
  signature: string;
  at: string;
};

/** Who a tranche releases to, as fixed in the escrow at creation. */
export type EscrowPayee = {
  address: string;
  /** `supplier`: a materials supplier. `contractor`: the escrow's contractor. */
  role: "supplier" | "contractor";
  /** True when the address is a server-held demo key. */
  demo: boolean;
};

/**
 * The BonaWork escrow on Solana devnet that holds the sandbox demo rand for a
 * case. One per report. The chain is the source of truth for tranche states;
 * this row keeps the addresses, the amounts as created and the signatures sent,
 * and `watch` marks the escrows the Escrow Watchdog (keeper) still scans.
 */
export const escrowCases = pgTable(
  "escrow_cases",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    cluster: text("cluster").notNull().$type<"devnet">().default("devnet"),
    escrowAddress: text("escrow_address").notNull(),
    vaultAddress: text("vault_address").notNull(),
    /** Hex SHA-256 of the case, as written into the escrow. */
    caseHash: text("case_hash").notNull(),
    termsHash: text("terms_hash").notNull(),
    funderAddress: text("funder_address").notNull(),
    /** `demo`: the server-held demo funder key. `wallet`: the funder's own wallet. */
    funderKind: text("funder_kind").notNull().$type<"demo" | "wallet">(),
    contractorAddress: text("contractor_address").notNull(),
    schoolAddress: text("school_address").notNull(),
    reviewerAddress: text("reviewer_address").notNull(),
    /** Payee per tranche: [Check 1, Check 2]. Empty on layout-1 (legacy) rows. */
    payees: jsonb("payees").notNull().$type<EscrowPayee[]>().default([]),
    /**
     * Escrow account layout. 1: before per-tranche payees (403 bytes, no longer
     * decodable by this client). 2: with payees (435 bytes).
     */
    layout: integer("layout").notNull().default(1),
    /** Cents of sandbox demo rand per tranche, as strings: [materials, completion]. */
    trancheAmounts: jsonb("tranche_amounts").notNull().$type<[string, string]>(),
    challengeSeconds: integer("challenge_seconds").notNull(),
    transactions: jsonb("transactions").notNull().$type<EscrowTxRecord[]>().default([]),
    /** Scanned by `/api/cron/watchdog` until both tranches are settled. */
    watch: boolean("watch").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("escrow_cases_report_idx").on(t.reportId),
    uniqueIndex("escrow_cases_escrow_idx").on(t.escrowAddress),
    index("escrow_cases_watch_idx").on(t.watch),
  ],
);

/** One confirmed line of a Repair Scout budget. Public: parts and prices only. */
export type RepairBudgetLine = {
  description: string;
  quantity: number;
  kind: "material" | "service";
  unitPriceCents: number;
};

/**
 * The repair budget the school confirmed with Repair Scout. It only prefills
 * the funder's escrow terms (total and the 40/60 split); the escrow itself is
 * what binds. One per report; confirming again replaces it.
 */
export const repairBudgets = pgTable("repair_budgets", {
  reportId: uuid("report_id")
    .primaryKey()
    .references(() => reports.id),
  totalCents: integer("total_cents").notNull(),
  materialsCents: integer("materials_cents").notNull(),
  completionCents: integer("completion_cents").notNull(),
  lines: jsonb("lines").notNull().$type<RepairBudgetLine[]>(),
  confirmedBy: uuid("confirmed_by").references(() => users.id),
  confirmedAt: text("confirmed_at").notNull(),
  /** Days from the money being locked to each check's deadline. Null = the defaults. */
  check1Days: integer("check1_days"),
  check2Days: integer("check2_days"),
});

/* -------------------------------- Paid calls -------------------------------- */

/**
 * How many paid calls (Bona AI, voice, price lookups) were made per day, per
 * bucket: `all` for the deployment, `user:<id>` for a real account and
 * `ip:<keyed hash>` for the walk-through. Counted here so the limit holds
 * across server instances. No question, answer or address is stored.
 */
export const paidCalls = pgTable(
  "paid_calls",
  {
    day: text("day").notNull(),
    bucket: text("bucket").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.bucket] })],
);

/* ---------------------------- Disputes and exceptions ---------------------------- */

/**
 * The school's objection to a signed check, and how it was decided. The words
 * are private to the repair's people; only their SHA-256 goes on chain.
 */
export const repairDisputes = pgTable(
  "repair_disputes",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    /** The check objected to: 0 or 1. */
    index: integer("index").notNull(),
    openedBy: uuid("opened_by")
      .notNull()
      .references(() => users.id),
    reason: text("reason").notNull(),
    reasonHash: text("reason_hash").notNull(),
    openedAt: text("opened_at").notNull(),
    openSignature: text("open_signature").notNull(),
    status: text("status")
      .notNull()
      .$type<"open" | "refunded" | "recheck" | "timed_out">(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decision: text("decision"),
    decisionHash: text("decision_hash"),
    decidedAt: text("decided_at"),
    decideSignature: text("decide_signature"),
  },
  (t) => [index("repair_disputes_report_idx").on(t.reportId)],
);

/**
 * The reviewer's "not approved yet" for a check, with what must be put right.
 * An application record: on chain the reviewer simply has not signed.
 * `claim_count` is how many times the contractor had asked for this check, so
 * a later resubmission is recognised.
 */
export const checkRejections = pgTable(
  "check_rejections",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    index: integer("index").notNull(),
    reviewerId: uuid("reviewer_id")
      .notNull()
      .references(() => users.id),
    reasons: text("reasons").notNull(),
    claimCount: integer("claim_count").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("check_rejections_report_idx").on(t.reportId)],
);

/**
 * An escrow that was started and never funded, kept for the record after it
 * was cancelled so the repair could be funded again.
 */
export const cancelledEscrows = pgTable(
  "cancelled_escrows",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    escrowAddress: text("escrow_address").notNull(),
    vaultAddress: text("vault_address").notNull(),
    funderAddress: text("funder_address").notNull(),
    /** The account that had started funding, when it was seated. */
    funderUserId: uuid("funder_user_id").references(() => users.id),
    transactions: jsonb("transactions").notNull().$type<EscrowTxRecord[]>(),
    cancelSignature: text("cancel_signature").notNull(),
    startedAt: text("started_at").notNull(),
    cancelledAt: text("cancelled_at").notNull(),
  },
  (t) => [index("cancelled_escrows_report_idx").on(t.reportId)],
);

/* ---------------------------------- Audit ---------------------------------- */

/**
 * What operators and administrators did to accounts, organisations and
 * repairs. Append-only. The summary names accounts by id and public label,
 * and never holds a password, a token or a link.
 */
export const adminAudit = pgTable(
  "admin_audit",
  {
    id: uuid("id").primaryKey(),
    actorId: uuid("actor_id").references(() => users.id),
    action: text("action").notNull(),
    subjectType: text("subject_type").notNull(),
    subjectId: text("subject_id"),
    summary: text("summary").notNull(),
    at: text("at").notNull(),
  },
  (t) => [index("admin_audit_at_idx").on(t.at)],
);

/* ------------------------------- Notifications ------------------------------ */

/**
 * A short in-app note for one person about one repair. The text never holds a
 * name, an amount or evidence. `dedupe_key` stops the same event making the
 * same note twice for the same person.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    reportId: uuid("report_id").references(() => reports.id),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    createdAt: text("created_at").notNull(),
    readAt: text("read_at"),
  },
  (t) => [
    uniqueIndex("notifications_user_dedupe_idx").on(t.userId, t.dedupeKey),
    index("notifications_user_created_idx").on(t.userId, t.createdAt),
  ],
);

/* ------------------------------ Account links ------------------------------ */

/**
 * One-time links: an invite to make an account, or a password reset. Only the
 * SHA-256 of the token is stored, so a copy of this table opens nothing. The
 * person who makes a link sends it themselves (WhatsApp, email); the platform
 * sends no mail yet.
 */
export const accountLinks = pgTable(
  "account_links",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull().$type<"invite" | "reset">(),
    tokenHash: text("token_hash").notNull(),
    /** Invites: the role the new account gets, and its school when it has one. */
    role: text("role").$type<UserRole>(),
    institutionId: uuid("institution_id").references(() => institutions.id),
    /** Invites: when set, only this email address can accept. */
    email: text("email"),
    /** Invites: the new account is a platform operator. */
    operator: boolean("operator").notNull().default(false),
    /** Invites: the organisation the new account joins, and whether as its admin. */
    organisationId: uuid("organisation_id").references(() => organisations.id),
    orgAdmin: boolean("org_admin").notNull().default(false),
    /** Resets: whose password it sets. */
    userId: uuid("user_id").references(() => users.id),
    /** A private note for the person who made it, e.g. "Mr Dube, plumber". */
    note: text("note"),
    /** Null for the first operator's invite, which is made from the command line. */
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    usedAt: text("used_at"),
    usedBy: uuid("used_by").references(() => users.id),
    revokedAt: text("revoked_at"),
  },
  (t) => [
    uniqueIndex("account_links_token_idx").on(t.tokenHash),
    index("account_links_created_by_idx").on(t.createdBy),
  ],
);

export type AccountLinkRow = typeof accountLinks.$inferSelect;

/** The three people a repair's money depends on. */
export const CASE_PARTY_ROLES = ["funder", "contractor", "reviewer"] as const;
export type CasePartyRole = (typeof CASE_PARTY_ROLES)[number];

/**
 * Who holds each seat on a repair: the funder who locks the money, the
 * contractor who asks for it, and the reviewer who checks the work. One
 * account per seat per report. The escrow routes refuse anyone else, so an
 * account with the right role cannot act on a repair it is not part of.
 */
export const caseParties = pgTable(
  "case_parties",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    role: text("role").notNull().$type<CasePartyRole>(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    /** Who put them there. The same account when a funder or reviewer took the seat. */
    assignedBy: uuid("assigned_by").references(() => users.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("case_parties_report_role_idx").on(t.reportId, t.role),
    index("case_parties_user_idx").on(t.userId),
  ],
);

export type CasePartyRow = typeof caseParties.$inferSelect;
export type RepairBudgetRow = typeof repairBudgets.$inferSelect;
export type EscrowCaseRow = typeof escrowCases.$inferSelect;
export type InstitutionRow = typeof institutions.$inferSelect;
export type UserRow = typeof users.$inferSelect;
export type ReportRow = typeof reports.$inferSelect;
export type CaseEventRow = typeof caseEvents.$inferSelect;
export type EvidenceRow = typeof evidenceCommitments.$inferSelect;
export type NotificationRow = typeof notifications.$inferSelect;
export type OrganisationRow = typeof organisations.$inferSelect;
export type AdminAuditRow = typeof adminAudit.$inferSelect;
export type RepairDisputeRow = typeof repairDisputes.$inferSelect;
export type CheckRejectionRow = typeof checkRejections.$inferSelect;
export type EndorsementRow = typeof endorsements.$inferSelect;
export type InterimProtectionRow = typeof interimProtections.$inferSelect;
export type RepairClaimRow = typeof repairClaims.$inferSelect;
export type IndependentReviewRow = typeof independentReviews.$inferSelect;
export type CommitmentDocumentRow = typeof commitmentDocuments.$inferSelect;
export type LedgerJobRow = typeof ledgerJobs.$inferSelect;
export type WorkOrderRow = typeof workOrders.$inferSelect;
export type WorkOrderVersionRow = typeof workOrderVersions.$inferSelect;
export type InvoiceRow = typeof invoices.$inferSelect;
export type GoodsReceiptRow = typeof goodsReceipts.$inferSelect;
export type MatchResultRow = typeof matchResults.$inferSelect;
export type ReleaseInstructionRow = typeof releaseInstructions.$inferSelect;

/* ======================== Tab 1 (product/platform) ======================== */

/**
 * A file an operator removed. The evidence row stays, with its fingerprint and
 * time of upload; only the bytes go. `bytes_deleted_at` is null while the
 * store has not confirmed the deletion; the file is refused to everyone from
 * the moment this row exists.
 */
export const evidenceRemovals = pgTable("evidence_removals", {
  evidenceId: uuid("evidence_id")
    .primaryKey()
    .references(() => evidenceCommitments.id),
  removedBy: uuid("removed_by")
    .notNull()
    .references(() => users.id),
  /** Why, in the operator's words. Read by operators only. */
  reason: text("reason").notNull(),
  removedAt: text("removed_at").notNull(),
  bytesDeletedAt: text("bytes_deleted_at"),
});

/**
 * Every email the platform tried to send. `payload` is the encrypted subject
 * and text (an invite's text holds its one-time link); it is cleared as soon
 * as the message is finished with.
 */
export const emailMessages = pgTable(
  "email_messages",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull().$type<"turn" | "invite" | "reset">(),
    userId: uuid("user_id").references(() => users.id),
    /** The invite or reset link it carries, so a cancelled link is not sent. */
    linkId: uuid("link_id").references(() => accountLinks.id),
    toAddress: text("to_address").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    payload: text("payload"),
    /**
     * `uncertain`: the provider may or may not have taken it, so it is never
     * sent again. `recorded`: the local provider, which sends nothing.
     */
    status: text("status")
      .notNull()
      .$type<
        "pending" | "sending" | "sent" | "recorded" | "failed" | "uncertain" | "cancelled"
      >(),
    attempts: integer("attempts").notNull().default(0),
    /** A short code such as `http_429`. Never the provider's own text. */
    lastError: text("last_error"),
    providerId: text("provider_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    nextAttemptAt: text("next_attempt_at").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    uniqueIndex("email_messages_dedupe_idx").on(t.dedupeKey),
    index("email_messages_status_idx").on(t.status, t.nextAttemptAt),
  ],
);

/** An operator's authenticator app. Off until `confirmed_at` is set. */
export const twoStepLogins = pgTable("two_step_logins", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  /** Encrypted. */
  secret: text("secret").notNull(),
  confirmedAt: text("confirmed_at"),
  /** The last 30-second step accepted, so a code works once. */
  lastStep: integer("last_step").notNull().default(0),
  /** SHA-256 of each unused recovery code. */
  recoveryHashes: jsonb("recovery_hashes").notNull().$type<string[]>().default([]),
  failed: integer("failed").notNull().default(0),
  lockedUntil: text("locked_until"),
  createdAt: text("created_at").notNull(),
});

/** Which version of the privacy notice and the terms a person accepted. */
export const policyAcceptances = pgTable(
  "policy_acceptances",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    document: text("document").notNull().$type<"privacy" | "terms">(),
    version: text("version").notNull(),
    acceptedAt: text("accepted_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.document, t.version] })],
);

/** Someone asked to see, correct or delete their information. */
export const dataRequests = pgTable(
  "data_requests",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull().$type<"see" | "correct" | "delete">(),
    /** The account it is about, when there is one. */
    userId: uuid("user_id").references(() => users.id),
    /** How to reach someone without an account. Cleared when the request closes. */
    contact: text("contact"),
    details: text("details").notNull().default(""),
    status: text("status").notNull().$type<"open" | "done" | "refused">(),
    createdAt: text("created_at").notNull(),
    loggedBy: uuid("logged_by").references(() => users.id),
    closedAt: text("closed_at"),
    closedBy: uuid("closed_by").references(() => users.id),
    /** What was done, or why it was refused. */
    outcome: text("outcome"),
  },
  (t) => [index("data_requests_status_idx").on(t.status)],
);

/** When each scheduled job last started and last finished without an error. */
export const jobRuns = pgTable("job_runs", {
  name: text("name").primaryKey(),
  startedAt: text("started_at").notNull(),
  okAt: text("ok_at"),
  /** The kind of error, e.g. `TypeError`. Null after a good run. */
  lastError: text("last_error"),
});

export type EmailMessageRow = typeof emailMessages.$inferSelect;
export type TwoStepLoginRow = typeof twoStepLogins.$inferSelect;
export type DataRequestRow = typeof dataRequests.$inferSelect;

/* ---------------------- Tab 2: community and school ---------------------- */

export const MODERATION_DECLINE_REASONS = [
  "safeguarding",
  "names_person",
  "not_a_repair",
  "duplicate",
  "spam",
] as const;
export type ModerationDeclineReason = (typeof MODERATION_DECLINE_REASONS)[number];

/**
 * An operator's decision on what the public may read of a report at a real
 * school. No row means nobody has decided: the wording stays private. The
 * report's own text is never changed; approved wording is copied here.
 */
export const reportModeration = pgTable(
  "report_moderation",
  {
    reportId: uuid("report_id")
      .primaryKey()
      .references(() => reports.id),
    state: text("state").notNull().$type<"approved" | "declined">(),
    /** What the public reads. Set when approved, null when declined. */
    publicTitle: text("public_title"),
    publicDescription: text("public_description"),
    publicLocation: text("public_location"),
    /** True when the public wording differs from the report's own. */
    edited: boolean("edited").notNull().default(false),
    declineReason: text("decline_reason").$type<ModerationDeclineReason>(),
    /** A safety concern the school itself may not read: it may be about its staff. */
    hiddenFromSchool: boolean("hidden_from_school").notNull().default(false),
    /** The operator's own note. Operators only. */
    note: text("note"),
    decidedBy: uuid("decided_by")
      .notNull()
      .references(() => users.id),
    decidedAt: text("decided_at").notNull(),
  },
  (t) => [index("report_moderation_state_idx").on(t.state)],
);

export type ReportModerationRow = typeof reportModeration.$inferSelect;

export const SAFETY_SERVICES = [
  "police",
  "social_development",
  "child_protection",
] as const;
export type SafetyService = (typeof SAFETY_SERVICES)[number];

/**
 * Who an operator phoned about a safety concern (a report declined as
 * `safeguarding`). The concern is open until a call is recorded.
 */
export const safetyCalls = pgTable(
  "safety_calls",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    service: text("service").notNull().$type<SafetyService>(),
    phonedAt: text("phoned_at").notNull(),
    caseNumber: text("case_number").notNull(),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    recordedAt: text("recorded_at").notNull(),
  },
  (t) => [index("safety_calls_report_idx").on(t.reportId)],
);

export type SafetyCallRow = typeof safetyCalls.$inferSelect;

/**
 * How many signed-out reports came from one network address or went to one
 * school in a window of time. An address is stored only as a keyed hash that
 * changes every day, and rows are deleted after two days.
 */
export const reportLimits = pgTable(
  "report_limits",
  {
    window: text("window").notNull(),
    bucket: text("bucket").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.window, t.bucket] })],
);

/**
 * The key a phone makes for one report. A second send with the same key gets
 * the first report back instead of making another.
 */
export const reportSubmissions = pgTable("report_submissions", {
  key: uuid("key").primaryKey(),
  reportId: uuid("report_id").notNull(),
  createdAt: text("created_at").notNull(),
});

/* --------- Tab 3: funder, contractor, reviewer and operator screens --------- */

/**
 * One version of the named contractor's quote for a repair. A version is never
 * edited: asking for changes closes it and the contractor sends the next one.
 * The lines are private to the repair's people. An accepted quote is copied
 * into `repair_budgets`, which is what the funder's money is locked against.
 */
export const repairQuotes = pgTable(
  "repair_quotes",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    /** 1-based, per repair. */
    version: integer("version").notNull(),
    contractorId: uuid("contractor_id")
      .notNull()
      .references(() => users.id),
    lines: jsonb("lines").notNull().$type<RepairBudgetLine[]>(),
    totalCents: integer("total_cents").notNull(),
    /** What the contractor wants the school to know, in their own words. */
    note: text("note").notNull().default(""),
    /** The contractor's own quotation document, when they attached one. */
    evidenceId: uuid("evidence_id").references(() => evidenceCommitments.id),
    status: text("status")
      .notNull()
      .$type<"sent" | "changes_asked" | "accepted" | "replaced">(),
    sentAt: text("sent_at").notNull(),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: text("decided_at"),
    /** What the school asked to be changed. */
    reason: text("reason"),
  },
  (t) => [uniqueIndex("repair_quotes_report_version_idx").on(t.reportId, t.version)],
);

export type RepairQuoteRow = typeof repairQuotes.$inferSelect;

/** Who a reviewer said they know on a repair. */
export const CONFLICT_KINDS = ["school", "contractor", "funder", "other"] as const;
export type ConflictKind = (typeof CONFLICT_KINDS)[number];

/**
 * A reviewer said they know someone on a repair, so they gave up the seat.
 * They can never be assigned to that repair again. The note is for operators.
 */
export const reviewerConflicts = pgTable(
  "reviewer_conflicts",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    reviewerId: uuid("reviewer_id")
      .notNull()
      .references(() => users.id),
    knows: text("knows").notNull().$type<ConflictKind>(),
    note: text("note").notNull().default(""),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("reviewer_conflicts_report_reviewer_idx").on(t.reportId, t.reviewerId),
  ],
);

/* ----------------------------- Tab 4: bank payments ----------------------------- */

export type BankPaymentState =
  | "committed"
  | "payment_due"
  | "funder_says_sent"
  | "contractor_confirmed"
  | "problem_reported";

export type BankWorkStage =
  "waiting" | "asked" | "fix_needed" | "signed" | "objected" | "ended";

/** Where one check stands. Changed only under a lock on its repair. */
export type BankCheck = {
  payment: BankPaymentState;
  work: BankWorkStage;
  /** How many times the contractor has asked for it. */
  claims: number;
  /** After this the funder may end a check the contractor has not asked for. */
  deadline: string | null;
  signedBy: string | null;
  signedAt: string | null;
  /** The school may object until then. */
  objectUntil: string | null;
  dueAt: string | null;
  payBy: string | null;
  sentAt: string | null;
  problem: {
    by: "funder" | "contractor";
    kind: "cannot_pay" | "not_arrived" | "part";
    at: string;
  } | null;
  /** One-time reminders already sent. */
  reminded: ("late" | "silent" | "undecided")[];
};

/**
 * A funder's commitment to pay a contractor straight from their own bank.
 * BonaWork holds no money and stores no bank details. Everything agreed is
 * copied here and does not change. `reopened`: ended before work started, so
 * the repair could be funded again.
 */
export const bankCommitments = pgTable(
  "bank_commitments",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    funderId: uuid("funder_id")
      .notNull()
      .references(() => users.id),
    contractorId: uuid("contractor_id")
      .notNull()
      .references(() => users.id),
    /** Whole cents: [Check 1, Check 2]. */
    amounts: jsonb("amounts").notNull().$type<[number, number]>(),
    feeBps: integer("fee_bps").notNull().default(0),
    feeCents: integer("fee_cents").notNull().default(0),
    challengeSeconds: integer("challenge_seconds").notNull(),
    payDays: integer("pay_days").notNull(),
    checkDays: jsonb("check_days").notNull().$type<[number, number]>(),
    termsVersion: text("terms_version").notNull(),
    offerHash: text("offer_hash").notNull(),
    checks: jsonb("checks").notNull().$type<[BankCheck, BankCheck]>(),
    startedAt: text("started_at"),
    endedAt: text("ended_at"),
    reopened: boolean("reopened").notNull().default(false),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("bank_commitments_live_idx")
      .on(t.reportId)
      .where(sql`${t.reopened} = false`),
    index("bank_commitments_funder_idx").on(t.funderId),
  ],
);

/** One EFT: what the funder says they sent, and what the contractor says arrived. */
export const bankTransfers = pgTable(
  "bank_transfers",
  {
    id: uuid("id").primaryKey(),
    commitmentId: uuid("commitment_id")
      .notNull()
      .references(() => bankCommitments.id),
    index: integer("index").notNull(),
    /** Null when the contractor reported money the funder had not recorded. */
    evidenceId: uuid("evidence_id").references(() => evidenceCommitments.id),
    /** The proof's fingerprint. One proof can be used once, on any repair. */
    evidenceDigest: text("evidence_digest"),
    amountCents: integer("amount_cents").notNull(),
    reference: text("reference"),
    sentOn: text("sent_on"),
    /** Null until the contractor answers; 0 when it did not arrive. */
    receivedCents: integer("received_cents"),
    answeredAt: text("answered_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("bank_transfers_digest_idx").on(t.evidenceDigest),
    index("bank_transfers_commitment_idx").on(t.commitmentId),
  ],
);

/** The hash-linked record of a repair's bank payments. Entries are only added. */
export const bankPaymentEvents = pgTable(
  "bank_payment_events",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    commitmentId: uuid("commitment_id").notNull(),
    seq: integer("seq").notNull(),
    kind: text("kind").notNull(),
    index: integer("index"),
    /** Null when the clock moved it. */
    actorId: uuid("actor_id"),
    at: text("at").notNull(),
    /** Ids, amounts, fingerprints and salted hashes. Never names or words. */
    payload: jsonb("payload").notNull().$type<Record<string, unknown>>(),
    prevHash: text("prev_hash").notNull(),
    hash: text("hash").notNull(),
    /** The caller's id for this request, so a repeat changes nothing. */
    requestId: uuid("request_id"),
  },
  (t) => [
    uniqueIndex("bank_payment_events_seq_idx").on(t.reportId, t.seq),
    uniqueIndex("bank_payment_events_request_idx").on(t.reportId, t.requestId),
  ],
);

/** What someone wrote at a step. Private, and removable: the event keeps a salted hash. */
export const bankNotes = pgTable("bank_notes", {
  eventId: uuid("event_id")
    .primaryKey()
    .references(() => bankPaymentEvents.id),
  text: text("text").notNull(),
  salt: text("salt").notNull(),
});

export type BankCommitmentRow = typeof bankCommitments.$inferSelect;
export type BankTransferRow = typeof bankTransfers.$inferSelect;
export type BankPaymentEventRow = typeof bankPaymentEvents.$inferSelect;

/* ---------------- Tab 4: rand in and out through a partner (test mode) --------------- */

/**
 * One movement of test money. `deposit`, `to_token`, `to_rand` and `payout`
 * happen at the partner; `lock`, `release` and `refund` happen on Solana.
 */
export type RandLegKind =
  "deposit" | "to_token" | "lock" | "release" | "refund" | "to_rand" | "payout";

/** `wrong_amount`: it happened, but not for the amount asked. The route stops there. */
export type RandLegState = "pending" | "done" | "failed" | "wrong_amount";

export const randLegs = pgTable(
  "rand_legs",
  {
    /** Also the partner's idempotency key, so a retry cannot move money twice. */
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => reports.id),
    /** Groups one trip: money in for a repair, or money out for one check. */
    trip: text("trip").notNull(),
    kind: text("kind").notNull().$type<RandLegKind>(),
    /** Whole cents asked for, and what really moved. */
    amountCents: integer("amount_cents").notNull(),
    actualCents: integer("actual_cents"),
    feeCents: integer("fee_cents").notNull().default(0),
    state: text("state").notNull().$type<RandLegState>(),
    /** The partner's id, or the Solana signature. */
    externalId: text("external_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    uniqueIndex("rand_legs_trip_idx").on(t.reportId, t.trip, t.kind),
    uniqueIndex("rand_legs_external_idx").on(t.externalId),
  ],
);

/** Double entry: the lines of one leg always add up to zero. */
export const randEntries = pgTable(
  "rand_entries",
  {
    legId: uuid("leg_id")
      .notNull()
      .references(() => randLegs.id),
    account: text("account").notNull(),
    /** Plus for money into the account, minus for money out. */
    amountCents: integer("amount_cents").notNull(),
    at: text("at").notNull(),
  },
  (t) => [uniqueIndex("rand_entries_leg_idx").on(t.legId, t.account)],
);

/** Webhooks already handled, so a repeat does nothing. */
export const randNotices = pgTable("rand_notices", {
  id: text("id").primaryKey(),
  receivedAt: text("received_at").notNull(),
});

/** The sandbox partner's own books, kept apart from ours. */
export const randSandbox = pgTable("rand_sandbox", {
  key: uuid("key").primaryKey(),
  externalId: text("external_id").notNull(),
  kind: text("kind").notNull().$type<"deposit" | "to_token" | "to_rand" | "payout">(),
  askedCents: integer("asked_cents").notNull(),
  actualCents: integer("actual_cents").notNull(),
  feeCents: integer("fee_cents").notNull(),
  fails: boolean("fails").notNull(),
  readyAt: text("ready_at").notNull(),
});

export type RandLegRow = typeof randLegs.$inferSelect;

/* --------------------- Tab 5: people who sign themselves up --------------------- */

/**
 * What someone who signed themselves up says about who they are: the school
 * they run, or the organisation they work for. Nothing here grants anything:
 * an operator checks it, and only approving the account puts them in that
 * school or organisation.
 */
export const signUpRequests = pgTable("sign_up_requests", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id),
  /** Given for a school administrator: the school's EMIS number. */
  emis: text("emis"),
  /** The school's name as they typed it, for an operator to find or add it. */
  schoolName: text("school_name"),
  /** The organisation they say they work for; made, or joined, on approval. */
  organisationName: text("organisation_name"),
  /** Who they are and how to reach them, for the operator who checks. */
  note: text("note"),
  createdAt: text("created_at").notNull(),
  decidedAt: text("decided_at"),
});

export type SignUpRequestRow = typeof signUpRequests.$inferSelect;
