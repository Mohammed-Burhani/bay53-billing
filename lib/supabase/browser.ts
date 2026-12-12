"use client";

import { createBrowserClient } from "@supabase/ssr";
import { supabaseConfig } from "./config";

export function getBrowserClient() {
  return supabaseConfig ? createBrowserClient(supabaseConfig.url, supabaseConfig.key) : null;
}
