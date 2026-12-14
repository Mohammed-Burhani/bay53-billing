import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfig } from "@/lib/supabase/config";
import { boundedFetch } from "@/lib/supabase/request";

export async function GET(request: NextRequest) {
  const result = new URL("/", request.nextUrl.origin);
  const code = request.nextUrl.searchParams.get("code");
  const tokenHash = request.nextUrl.searchParams.get("token_hash");

  if (supabaseConfig && (code || tokenHash)) {
    const store = await cookies();
    const client = createServerClient(supabaseConfig.url, supabaseConfig.key, {
      global: { fetch: boundedFetch },
      cookies: {
        getAll: () => store.getAll(),
        setAll: values => {
          for (const { name, value, options } of values) store.set(name, value, options);
        },
      },
    });
    const recoveryToken = request.nextUrl.searchParams.get("type") === "recovery";
    const flowId = request.nextUrl.searchParams.get("sb_flow_id");
    const exchange = code ? await client.auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined) : null;
    const verification = !code && tokenHash ? await client.auth.verifyOtp({ type: recoveryToken ? "recovery" : "email", token_hash: tokenHash }) : null;
    if ((exchange && !exchange.error) || (verification && !verification.error)) {
      const recoveryCode = exchange && "redirectType" in exchange.data && exchange.data.redirectType === "recovery";
      if (recoveryCode || (!code && recoveryToken)) result.searchParams.set("reset", "password");
      return NextResponse.redirect(result, { headers: { "Cache-Control": "private, no-store" } });
    }
  }
  result.searchParams.set("auth", "confirmation-failed");
  return NextResponse.redirect(result, { headers: { "Cache-Control": "private, no-store" } });
}
