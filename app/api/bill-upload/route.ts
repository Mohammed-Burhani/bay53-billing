import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { billFormatHelp, billMime, maxBillBytes } from "@/lib/bill-extraction";
import { BillReadError, defaultBillModel, readBillWithGemini } from "@/lib/gemini-bill";
import { supabaseConfig } from "@/lib/supabase/config";
import { boundedFetch } from "@/lib/supabase/request";

const respond = (data: object, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
const error = (message: string, status: number) => respond({ error: message }, status);

export async function POST(request: Request) {
  if (!supabaseConfig) return error("Supabase is unavailable.", 503);
  const organization = request.headers.get("x-billing-organization") ?? "";
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(organization)) return error("Select a billing workspace.", 400);
  const store = await cookies();
  const client = createServerClient(supabaseConfig.url, supabaseConfig.key, {
    global: { fetch: boundedFetch },
    cookies: {
      getAll: () => store.getAll(),
      setAll: values => { for (const { name, value, options } of values) store.set(name, value, options); },
    },
  });
  const { data: { user }, error: authError } = await client.auth.getUser();
  if (authError || !user || user.id !== request.headers.get("x-billing-account")) return error("Sign in again to read this bill.", 401);
  const membership = await client.from("billing_members").select("role").eq("user_id", user.id)
    .eq("organization_id", organization).maybeSingle();
  if (membership.error) return error("Could not verify workspace access. Try again.", 503);
  if (!membership.data) return error("You do not have access to this workspace.", 403);

  const length = Number(request.headers.get("content-length"));
  if (length > maxBillBytes || !request.body) return error(billFormatHelp, 413);
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBillBytes) {
        await reader.cancel().catch(() => {});
        return error(billFormatHelp, 413);
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    return error("The upload was interrupted. Try sending the file again.", 400);
  } finally {
    reader.releaseLock();
  }
  const data = Buffer.concat(chunks, size);
  const mime = billMime(data);
  if (!mime || mime !== request.headers.get("content-type")) return error(billFormatHelp, 415);
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) return error("Set GEMINI_API_KEY on the server or enter the bill manually.", 503);
  let pageCount = 1;
  if (mime === "application/pdf") {
    try {
      const { PDFDocument } = await import("pdf-lib");
      pageCount = (await PDFDocument.load(data, { updateMetadata: false })).getPageCount();
      if (!pageCount) throw new Error("Empty PDF.");
    } catch {
      return error("The PDF pages could not be opened. Choose an unlocked copy or enter the details manually.", 422);
    }
  }
  try {
    const result = await readBillWithGemini({ data, mime, key, model: process.env.GEMINI_BILL_MODEL?.trim() || defaultBillModel,
      signal: request.signal, pageCount });
    if (result.classification === "multiple") return error("This file contains more than one bill. Split it into one file per bill.", 422);
    if (result.classification === "other") return error("This file does not appear to be a bill. Choose a billing document.", 422);
    return respond(result);
  } catch (cause) {
    return cause instanceof BillReadError ? error(cause.message, cause.status) : error("Could not read this bill. Try again.", 502);
  }
}
