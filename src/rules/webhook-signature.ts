import type { DiffFile, Finding, Rule } from "../types.js";
import { fullView, isAddedLine, matchAll } from "../text.js";
import { CODE_FILE, findMutatingHandlers, makeFinding, stripComments } from "./shared.js";

const VERIFY_SIGNALS: readonly RegExp[] = [
  /\.webhooks\.constructEvent(Async)?\s*\(/, // Stripe
  /\bconstructEvent(Async)?\s*\(/,
  /\bverifyWebhook\w*\s*\(/i, // Clerk, generic helpers
  /\bnew\s+Webhook\s*\(/, // svix / standardwebhooks
  /\bwh\.verify\s*\(|\bwebhook\.verify\s*\(/i,
  /\.webhooks\.(verify|unwrap|verifyAndReceive)\s*\(/, // Octokit, Dodo SDK
  /\bverifySignature\w*\s*\(/i,
  /\bvalidateSignature\w*\s*\(/i,
  /\bcheckSignature\w*\s*\(/i,
  /\bverify(Hmac|Webhook|Github|Stripe|Clerk|Dodo)\w*\s*\(/i,
  /\bcreateHmac\s*\(/,
  /\bcrypto\.subtle\.(verify|sign)\s*\(/,
  /\btimingSafeEqual\s*\(/,
  /\bvalidateEvent\s*\(/,
  /\bWebhooks\s*\(\s*\{\s*secret/, // @octokit/webhooks
];

interface Provider {
  name: string;
  test: RegExp;
  fix: string;
}

const PROVIDERS: readonly Provider[] = [
  {
    name: "Stripe",
    test: /stripe/i,
    fix: "Read the raw body with `await req.text()` and call `stripe.webhooks.constructEvent(body, req.headers.get('stripe-signature')!, process.env.STRIPE_WEBHOOK_SECRET!)` before trusting the event.",
  },
  {
    name: "GitHub",
    test: /github|x-hub-signature|octokit/i,
    fix: "Verify `x-hub-signature-256` with an HMAC-SHA256 of the raw body and your webhook secret (`@octokit/webhooks` `verify()`), compared with `timingSafeEqual`.",
  },
  {
    name: "Clerk",
    test: /clerk|svix/i,
    fix: "Use `verifyWebhook(req)` from `@clerk/nextjs/webhooks`, or svix `new Webhook(secret).verify(body, headers)` with the `svix-id`, `svix-timestamp` and `svix-signature` headers.",
  },
  {
    name: "Dodo Payments",
    test: /dodo/i,
    fix: "Verify the `webhook-id`, `webhook-timestamp` and `webhook-signature` headers with standardwebhooks `new Webhook(secret).verify(rawBody, headers)` or the SDK's `client.webhooks.unwrap()`.",
  },
];

const GENERIC_FIX =
  "Compute an HMAC of the raw request body with a shared secret and compare it to the signature header using `crypto.timingSafeEqual`. Reject the request when it does not match.";

const READS_BODY = /\b(req|request)\.(json|text|formData|arrayBuffer|body)\b|\bawait\s+buffer\s*\(/;

function isWebhookHandler(file: DiffFile, code: string): boolean {
  if (/webhook/i.test(file.path)) return true;
  return /\b(?:app|router)\.post\s*\(\s*['"`][^'"`]*webhook/i.test(code);
}

export const webhookSignature: Rule = {
  id: "webhook-signature",
  severity: "critical",
  title: "Webhook handler without signature verification",
  whyItMatters:
    "Webhook URLs are not secret. Without checking the signature, anyone can POST a fake `checkout.session.completed` or `user.created` event and your app will grant access, credit an account, or create users.",
  fixExample: {
    bad: `export async function POST(req: Request) {\n  const event = await req.json();\n  if (event.type === "checkout.session.completed") await grantAccess(event.data.object);\n  return new Response("ok");\n}`,
    good: `export async function POST(req: Request) {\n  const body = await req.text();\n  const sig = req.headers.get("stripe-signature")!;\n  const event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!);\n  if (event.type === "checkout.session.completed") await grantAccess(event.data.object);\n  return new Response("ok");\n}`,
  },
  docsSlug: "webhook-signature",
  detect(input) {
    const findings: Finding[] = [];
    for (const file of input.files) {
      if (!CODE_FILE.test(file.path)) continue;
      const view = fullView(file);
      if (!view) continue;
      const code = stripComments(view.text);
      if (!isWebhookHandler(file, code)) continue;
      if (!READS_BODY.test(code)) continue;
      if (VERIFY_SIGNALS.some((re) => re.test(code))) continue;

      let sites = findMutatingHandlers(file, { ...view, text: code });
      if (sites.length === 0) {
        // Plain function handlers in webhook files (e.g. a shared handler module).
        sites = [...matchAll(/export\s+(?:default\s+)?(?:async\s+)?function\b/g, code)].map(
          (m) => ({ kind: "fn", name: "handler", offset: m.index }),
        );
      }
      const site = sites[0];
      if (!site) continue;
      const line = view.lineAt(site.offset);
      if (!isAddedLine(file, line)) continue;
      const provider = PROVIDERS.find((p) => p.test.test(code) || p.test.test(file.path));
      findings.push(
        makeFinding(
          this,
          file.path,
          line,
          `${provider ? `${provider.name} webhook` : "Webhook"} handler reads the request body but never verifies the signature. Anyone who finds this URL can send forged events.`,
          provider?.fix ?? GENERIC_FIX,
          0.85,
        ),
      );
    }
    return findings;
  },
};
