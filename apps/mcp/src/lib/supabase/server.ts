import { createServerClient } from "@supabase/ssr";
import type { Database } from "@cd/db";
import { cookies } from "next/headers";
import { supabaseEnv } from "@/lib/env";

/** Supabase client bound to the user's session cookie (RLS applies). */
export async function supabaseServer() {
  const { url, key } = supabaseEnv();
  const store = await cookies();
  return createServerClient<Database>(url, key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component: cookies are read-only there.
        }
      },
    },
  });
}
