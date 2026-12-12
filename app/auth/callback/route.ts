import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseConfig } from "@/lib/supabase/config";

export async function GET(request: NextRequest) {
  const result = new URL("/", request.nextUrl.origin);
  const code = request.nextUrl.searchParams.get("code");
  const tokenHash = request.nextUrl.searchParams.get("token_hash");

  if (supabaseConfig && (code || tokenHash)) {
    const store = await cookies();
    const client = createServerClient(supabaseConfig.url, supabaseConfig.key, {
      cookies: {
        getAll: () => store.getAll(),
        setAll: values => {
          for (const { name, value, options } of values) store.set(name, value, options);
        },
      },
    });
    const { error } = code
      ? await client.auth.exchangeCodeForSession(code)
      : await client.auth.verifyOtp({ type: "email", token_hash: tokenHash! });
    if (!error) return NextResponse.redirect(result, { headers: { "Cache-Control": "private, no-store" } });
  }
  result.searchParams.set("auth", "confirmation-failed");
  return NextResponse.redirect(result, { headers: { "Cache-Control": "private, no-store" } });
}
