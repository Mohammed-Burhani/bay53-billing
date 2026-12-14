"use client";

import { createBrowserClient } from "@supabase/ssr";
import { supabaseConfig } from "./config";
import { boundedFetch } from "./request";

export function getBrowserClient() {
  return supabaseConfig ? createBrowserClient(supabaseConfig.url, supabaseConfig.key, {
    global: { fetch: boundedFetch },
    db: { retry: false },
  }) : null;
}
