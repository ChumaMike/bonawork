/**
 * Who carries an email. `ses` is Amazon SES, called directly over HTTPS.
 * `record` sends nothing: the delivery log is the result.
 *
 * Off unless `EMAIL_PROVIDER` is set. The SES names do not start with `AWS_`
 * because Vercel keeps those for itself.
 */
import { createHash, createHmac } from "node:crypto";

export type Email = { to: string; subject: string; text: string };

export type SendResult =
  | { status: "sent" | "recorded"; providerId: string | null }
  /** The provider did not take it. Worth trying again. */
  | { status: "retry"; error: string }
  /** The provider will never take it. */
  | { status: "failed"; error: string }
  /** It may have been taken. Trying again could send it twice. */
  | { status: "uncertain"; error: string };

export interface EmailProvider {
  readonly name: "ses" | "record";
  send(email: Email): Promise<SendResult>;
}

export type EmailSettings = { provider: EmailProvider; siteUrl: string };
export type EmailState = "off" | "incomplete" | "record" | "ses";

type Source = Record<string, string | undefined>;

const SES_NEEDS = [
  "EMAIL_FROM",
  "SES_REGION",
  "SES_ACCESS_KEY_ID",
  "SES_SECRET_ACCESS_KEY",
] as const;

export function emailState(source: Source = process.env): EmailState {
  const choice = source.EMAIL_PROVIDER;
  if (choice !== "ses" && choice !== "record") return "off";
  if (!source.APP_URL || !URL.canParse(source.APP_URL)) return "incomplete";
  if (choice === "ses" && SES_NEEDS.some((name) => !source[name])) return "incomplete";
  return choice;
}

let override: EmailSettings | null = null;
/** Tests put their own provider here. */
export function setEmailSettings(settings: EmailSettings | null): void {
  override = settings;
}

/** Null while email is off or not fully set up. */
export function emailSettings(source: Source = process.env): EmailSettings | null {
  if (override) return override;
  const state = emailState(source);
  if (state === "off" || state === "incomplete") return null;
  return {
    siteUrl: new URL(source.APP_URL!).origin,
    provider:
      state === "record"
        ? recordProvider
        : sesProvider({
            from: source.EMAIL_FROM!,
            region: source.SES_REGION!,
            accessKeyId: source.SES_ACCESS_KEY_ID!,
            secretAccessKey: source.SES_SECRET_ACCESS_KEY!,
          }),
  };
}

export const recordProvider: EmailProvider = {
  name: "record",
  send: async () => ({ status: "recorded", providerId: null }),
};

// ---------------------------------------------------------------------- SES

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const hmac = (key: string | Buffer, text: string) =>
  createHmac("sha256", key).update(text).digest();

/** The `authorization` header AWS expects (Signature Version 4). */
export function signAws(input: {
  method: string;
  url: URL;
  /** Every header to sign, in lower case, `host` and `x-amz-date` included. */
  headers: Record<string, string>;
  body: string;
  region: string;
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
}): string {
  const names = Object.keys(input.headers).sort();
  const signed = names.join(";");
  const stamp = input.headers["x-amz-date"];
  const day = stamp.slice(0, 8);
  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const canonical = [
    input.method,
    input.url.pathname,
    input.url.searchParams.toString(),
    ...names.map((name) => `${name}:${input.headers[name]}`),
    "",
    signed,
    sha256(input.body),
  ].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256(canonical)].join("\n");
  const key = [input.region, input.service, "aws4_request"].reduce(
    (k, part) => hmac(k, part),
    hmac(`AWS4${input.secretAccessKey}`, day),
  );
  return `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${hmac(key, toSign).toString("hex")}`;
}

/** Errors from before any of the request left this machine. */
const NEVER_LEFT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

export function sesProvider(config: {
  from: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): EmailProvider {
  return {
    name: "ses",
    async send(email) {
      const url = new URL(
        `https://email.${config.region}.amazonaws.com/v2/email/outbound-emails`,
      );
      const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" });
      const body = JSON.stringify({
        FromEmailAddress: config.from,
        Destination: { ToAddresses: [email.to] },
        Content: {
          Simple: { Subject: utf8(email.subject), Body: { Text: utf8(email.text) } },
        },
      });
      const headers = {
        "content-type": "application/json",
        host: url.host,
        "x-amz-date": new Date().toISOString().replace(/[-:]|\.\d{3}/g, ""),
      };
      const authorization = signAws({
        method: "POST",
        url,
        headers,
        body,
        region: config.region,
        service: "ses",
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      });
      try {
        const response = await (config.fetcher ?? fetch)(url, {
          method: "POST",
          headers: {
            "content-type": headers["content-type"],
            "x-amz-date": headers["x-amz-date"],
            authorization,
          },
          body,
          signal: AbortSignal.timeout(config.timeoutMs ?? 5_000),
        });
        if (response.ok) {
          const reply = (await response.json().catch(() => ({}))) as {
            MessageId?: string;
          };
          return { status: "sent", providerId: reply.MessageId ?? null };
        }
        const error = `http_${response.status}`;
        // 403 is a wrong or expired key: fixing the setting lets the retry work.
        return response.status === 429 ||
          response.status === 403 ||
          response.status >= 500
          ? { status: "retry", error }
          : { status: "failed", error };
      } catch (caught) {
        const code = ((caught as Error).cause as { code?: string } | undefined)?.code;
        return code && NEVER_LEFT.has(code)
          ? { status: "retry", error: code }
          : { status: "uncertain", error: "no_reply" };
      }
    },
  };
}
