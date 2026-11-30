import type { Rule } from "../types.js";
import { supabaseRls } from "./supabase-rls.js";
import { missingAuth } from "./missing-auth.js";
import { webhookSignature } from "./webhook-signature.js";
import { leakedSecret } from "./leaked-secret.js";
import { unboundedLlmCall } from "./unbounded-llm-call.js";
import { missingInputValidation } from "./missing-input-validation.js";
import { dangerousPattern } from "./dangerous-pattern.js";
import { nextPublicSecret } from "./next-public-secret.js";

export const rules: readonly Rule[] = [
  leakedSecret,
  nextPublicSecret,
  supabaseRls,
  webhookSignature,
  missingAuth,
  dangerousPattern,
  missingInputValidation,
  unboundedLlmCall,
];

export {
  supabaseRls,
  missingAuth,
  webhookSignature,
  leakedSecret,
  unboundedLlmCall,
  missingInputValidation,
  dangerousPattern,
  nextPublicSecret,
};
