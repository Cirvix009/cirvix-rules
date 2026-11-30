import type { Finding, Rule } from "../types.js";
import { fullView, isAddedLine } from "../text.js";
import { findMutatingHandlers, isServerActionFile, makeFinding, stripComments } from "./shared.js";

const BODY_READ =
  /await\s+(?:req|request)\.(?:json|formData)\s*\(\s*\)|\b(?:req|request)\.body\b|\bformData\.get\s*\(/g;

const VALIDATION_SIGNALS: readonly RegExp[] = [
  /\bfrom\s+['"](zod|zod\/v4|yup|valibot|joi|superstruct|ajv|typia|arktype|@sinclair\/typebox|class-validator|@effect\/schema|effect)['"]/,
  /\bz\.(object|string|number|array|enum|union|discriminatedUnion|coerce)\s*\(/,
  /\.safeParse(Async)?\s*\(/,
  /(?<!JSON)\.parse(Async)?\s*\(/,
  /\bvalidate\w*\s*\(/i,
  /\bassert\w*\s*\(/i,
  /\bv\.(parse|safeParse|object)\s*\(/,
  /\bis\w+Valid\w*\s*\(/i,
  /\btypeof\s+[\w.?[\]'"]+\s*[!=]==?\s*['"](string|number|boolean|object)['"]/,
  /\bNumber\.isFinite\s*\(|\bNumber\.isInteger\s*\(/,
  /\bschema\b/i,
  /\bnext-safe-action\b|\bcreateSafeActionClient\b|\bactionClient\b/,
  /\bzfd\b|\bzod-form-data\b/,
];

export const missingInputValidation: Rule = {
  id: "missing-input-validation",
  severity: "medium",
  title: "Request body used without validation",
  whyItMatters:
    'TypeScript types vanish at runtime. A handler that trusts `await req.json()` will happily accept extra fields (`role: "admin"`), wrong types, or huge payloads, and pass them straight to your database.',
  fixExample: {
    bad: `export async function POST(req: Request) {\n  const body = await req.json();\n  await db.user.update({ where: { id }, data: body });\n}`,
    good: `const Body = z.object({ name: z.string().min(1).max(100) });\n\nexport async function POST(req: Request) {\n  const parsed = Body.safeParse(await req.json());\n  if (!parsed.success) return new Response("Bad request", { status: 400 });\n  await db.user.update({ where: { id }, data: parsed.data });\n}`,
  },
  docsSlug: "missing-input-validation",
  detect(input) {
    const findings: Finding[] = [];
    for (const file of input.files) {
      if (/webhook/i.test(file.path)) continue; // covered by signature verification
      const view = fullView(file);
      if (!view) continue;
      const code = stripComments(view.text);
      const handlers = findMutatingHandlers(file, { ...view, text: code });
      if (handlers.length === 0) continue;
      if (VALIDATION_SIGNALS.some((re) => re.test(code))) continue;

      BODY_READ.lastIndex = 0;
      const read = BODY_READ.exec(code);
      if (!read) continue;
      // formData.get() only counts inside server actions.
      if (read[0].startsWith("formData") && !isServerActionFile(code)) continue;
      const line = view.lineAt(read.index);
      if (!isAddedLine(file, line)) continue;
      findings.push(
        makeFinding(
          this,
          file.path,
          line,
          "Request input is read and used without any validation in this file. Callers can send any shape, type, or size.",
          "Parse the input with a schema (`z.object({...}).safeParse(body)`) and return 400 on failure. Only pass `parsed.data` onward.",
          0.6,
        ),
      );
    }
    return findings;
  },
};
