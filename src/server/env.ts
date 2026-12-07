import { z } from "zod";
import { SOLANA_CHAINS } from "@/shared";

const PrivateKey = z
  .string()
  .regex(/^0x[0-9a-fA-F]{64}$/, "expected a 0x-prefixed 32-byte hex key");
/** Base58 or a JSON byte array. Parsed fully (and never echoed) in src/server/solana/keys.ts. */
const SolanaSecret = z
  .string()
  .regex(
    /^\s*(\[[\d,\s]+\]|[1-9A-HJ-NP-Za-km-z]{80,90})\s*$/,
    "expected base58 or a JSON byte array",
  );
const Address = z.string().regex(/^0x[0-9a-fA-F]{40}$/, "expected a 0x-prefixed address");

/** The variable that holds the signing key of each on-chain role. Server-side only. */
export const LEDGER_KEY_ENV = {
  registrar: "LEDGER_REGISTRAR_PRIVATE_KEY",
  school_admin: "LEDGER_SCHOOL_ADMIN_PRIVATE_KEY",
  reviewer: "LEDGER_REVIEWER_PRIVATE_KEY",
  buyer: "LEDGER_BUYER_PRIVATE_KEY",
  supplier: "LEDGER_SUPPLIER_PRIVATE_KEY",
  receiver: "LEDGER_RECEIVER_PRIVATE_KEY",
  payment_approver: "LEDGER_PAYMENT_APPROVER_PRIVATE_KEY",
} as const;

/**
 * Server-side configuration. Every variable is documented in `.env.example`.
 * Nothing is required to run locally: without a database the app uses an
 * in-process store, and without a complete LEDGER_* set it uses the in-memory
 * ledger (clearly labelled as not a blockchain).
 */
const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    /* Backend */
    DATABASE_URL: z.string().min(1).optional(),
    /** Supabase's certificate (PEM text). Set: the database server is checked. */
    DATABASE_CA_CERT: z.string().optional(),
    /** PGlite data directory used when DATABASE_URL is unset (`memory` = ephemeral). */
    PGLITE_DATA_DIR: z.string().min(1).default(".data/pglite"),
    AUTH_SECRET: z.string().min(32).optional(),
    /**
     * Disk fallback for evidence when no Blob token is set. On Vercel the
     * project directory is read-only, so the default moves to /tmp (ephemeral:
     * fine for a preview, not for the demo — set BLOB_READ_WRITE_TOKEN).
     */
    EVIDENCE_STORAGE_DIR: z
      .string()
      .min(1)
      .default(process.env.VERCEL ? "/tmp/bona-evidence" : ".evidence"),
    BLOB_READ_WRITE_TOKEN: z.string().min(1).optional(),
    /** A Blob store connected without a token: Vercel proves who we are instead. */
    BLOB_STORE_ID: z.string().optional(),
    /** `true`: this server's evidence folder is kept and backed up. Ignored on Vercel. */
    EVIDENCE_DISK_IS_PERMANENT: z.string().optional(),
    /** Counts files older than this. Nothing is deleted. */
    EVIDENCE_RETENTION_DAYS: z.string().optional(),
    /** The site's own address, for links in emails. */
    APP_URL: z.string().optional(),
    /** `ses`, `record` (send nothing, log only) or unset (off). */
    EMAIL_PROVIDER: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    SES_REGION: z.string().optional(),
    SES_ACCESS_KEY_ID: z.string().optional(),
    SES_SECRET_ACCESS_KEY: z.string().optional(),
    /** Encrypts two-step secrets and unsent emails. Default: a key from AUTH_SECRET. */
    DATA_ENCRYPTION_KEY: z.string().optional(),
    /** `off` lets operators sign in without a code on a local production build. Ignored on Vercel. */
    OPERATOR_TWO_STEP: z.string().optional(),
    /**
     * Password of every seeded test account. Unset: local development and
     * tests use `LOCAL_TEST_PASSWORD`; in production the test accounts have no
     * password at all and are reached through the walk-through only.
     */
    DEMO_ACCOUNT_PASSWORD: z.string().min(8).optional(),
    /** Shared secret for `POST /api/ledger/retry` (Vercel cron sends it as a bearer token). */
    CRON_SECRET: z.string().min(1).optional(),
    /** Set by Vercel at runtime; the file system there is read-only. */
    VERCEL: z.string().optional(),

    /* Ledger — decision D4 in docs/coordination/DEPENDENCIES.md */
    LEDGER_MODE: z.enum(["auto", "memory", "off"]).default("auto"),
    LEDGER_RPC_URL: z.url().optional(),
    /**
     * `solana:devnet` for BonaWork. `eip155:<n>` is still accepted for the
     * earlier EVM adapters, which refuse anything but Avalanche Fuji.
     */
    LEDGER_CHAIN_ID: z
      .string()
      .regex(/^(solana:devnet|eip155:\d+)$/, "expected solana:devnet")
      .default(SOLANA_CHAINS.devnet),
    /**
     * The BonaChainFactory. When set, the Bona Chain contracts are used and
     * LEDGER_CONTRACT_ADDRESS is ignored: nothing is written to it.
     */
    LEDGER_FACTORY_ADDRESS: Address.optional(),
    /** The earlier single BonaRegistry. Used only when no factory address is set. */
    LEDGER_CONTRACT_ADDRESS: Address.optional(),
    LEDGER_REGISTRAR_PRIVATE_KEY: PrivateKey.optional(),
    LEDGER_SCHOOL_ADMIN_PRIVATE_KEY: PrivateKey.optional(),
    LEDGER_REVIEWER_PRIVATE_KEY: PrivateKey.optional(),
    /* The four finance roles of InstitutionFinance. */
    LEDGER_BUYER_PRIVATE_KEY: PrivateKey.optional(),
    LEDGER_SUPPLIER_PRIVATE_KEY: PrivateKey.optional(),
    LEDGER_RECEIVER_PRIVATE_KEY: PrivateKey.optional(),
    LEDGER_PAYMENT_APPROVER_PRIVATE_KEY: PrivateKey.optional(),
    /**
     * `auto`: finance steps are written to the ledger when it can take them.
     * `off`: they are kept in the database only and the app says so.
     */
    LEDGER_FINANCE_MODE: z.enum(["auto", "off"]).default("auto"),

    /* Sign in with Google. Both set: the button shows. Either missing: it is off. */
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),

    /* Bona AI */
    AI_GATEWAY_API_KEY: z.string().min(1).optional(),
    /**
     * `auto`: use the AI Gateway when it can authenticate, with an API key or, on Vercel, the
     * project's own OIDC token (no key to create or store). `off`: always the keyword fallback.
     */
    AI_MODE: z.enum(["auto", "off"]).default("auto"),
    AI_MODEL: z.string().min(1).default("google/gemini-2.5-flash-lite"),

    /* BonaWork on Solana devnet */
    /** Solana JSON-RPC endpoint. Default: the public devnet endpoint (rate limited). */
    SOLANA_RPC_URL: z.url().optional(),
    /**
     * Server-side Solana keys, base58 or a JSON array of 64 bytes. One per role,
     * never shared, never NEXT_PUBLIC_. See src/server/solana/keys.ts.
     */
    BONAWORK_ADMIN_KEY: SolanaSecret.optional(),
    BONAWORK_MATCH_KEY: SolanaSecret.optional(),
    BONAWORK_DISPUTE_KEY: SolanaSecret.optional(),
    BONAWORK_FEEPAYER_KEY: SolanaSecret.optional(),
    BONAWORK_TREASURY_KEY: SolanaSecret.optional(),
    BONAWORK_KEEPER_KEY: SolanaSecret.optional(),
    /** DEMO ONLY: stands in for the contractor's own wallet in the sandbox. */
    BONAWORK_DEMO_CONTRACTOR_KEY: SolanaSecret.optional(),
    /** Local development only: folder of keypair files used when a key variable is unset. */
    BONAWORK_KEYS_DIR: z.string().min(1).optional(),

    /* Price check */
    /** Firecrawl key for the invoice price check. Without it every line is `unavailable`. */
    FIRECRAWL_API_KEY: z.string().min(1).optional(),

    /* Bona Agent voice (ElevenLabs). Server only; without the key voice says "not set up". */
    ELEVENLABS_API_KEY: z.string().min(1).optional(),
    /** Voice for read-aloud. Default: a premade ElevenLabs voice. */
    ELEVENLABS_VOICE_ID: z.string().min(1).optional(),
    /** Text-to-speech model. Default: eleven_multilingual_v2. */
    ELEVENLABS_TTS_MODEL: z.string().min(1).optional(),
  })
  .refine(
    (e) => {
      // Hex is case-insensitive: the same key in another case is still the same key.
      const keys = Object.values(LEDGER_KEY_ENV)
        .map((name) => e[name]?.toLowerCase())
        .filter(Boolean);
      return new Set(keys).size === keys.length;
    },
    {
      message:
        "The ledger private keys must all differ: one key per on-chain role, never shared.",
    },
  )
  .refine(
    (e) =>
      !e.LEDGER_FACTORY_ADDRESS ||
      !e.LEDGER_CONTRACT_ADDRESS ||
      e.LEDGER_FACTORY_ADDRESS.toLowerCase() !== e.LEDGER_CONTRACT_ADDRESS.toLowerCase(),
    {
      message:
        "LEDGER_FACTORY_ADDRESS must be the BonaChainFactory, not the BonaRegistry in LEDGER_CONTRACT_ADDRESS.",
    },
  );

export type Env = z.infer<typeof EnvSchema>;

/** The seeded test accounts' password on a developer's machine. Never used in production. */
export const LOCAL_TEST_PASSWORD = "bona-demo-2026";

/**
 * The password that signs in to a test account, or null when test accounts
 * have none: production with `DEMO_ACCOUNT_PASSWORD` unset.
 */
export function testAccountPassword(
  env: Pick<Env, "NODE_ENV" | "DEMO_ACCOUNT_PASSWORD">,
): string | null {
  if (env.DEMO_ACCOUNT_PASSWORD) return env.DEMO_ACCOUNT_PASSWORD;
  return env.NODE_ENV === "production" ? null : LOCAL_TEST_PASSWORD;
}

/** Parse and validate environment variables. Throws with a readable list of problems. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(
      `Invalid environment configuration:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return parsed.data;
}

let cached: Env | null = null;

/** Process-wide environment, parsed once. */
export function env(): Env {
  cached ??= loadEnv();
  return cached;
}
