import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

async function sendLink(formData: FormData) {
  "use server";
  const email = String(formData.get("email") ?? "").trim();
  if (!email) redirect("/login?e=1");
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? ""}`;
  const supabase = await supabaseServer();
  // Phase personal: sign-ups are closed; only users created by the admin can log in.
  await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: `${origin}/auth/callback` },
  });
  // Same answer whether or not the email exists (no account enumeration).
  redirect("/login?sent=1");
}

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const params = await searchParams;
  return (
    <main>
      <h1>Iniciar sesión</h1>
      {params.sent ? (
        <p>Si tu correo tiene una cuenta, te llegará un enlace para entrar. Revisa tu bandeja.</p>
      ) : (
        <form action={sendLink}>
          <label htmlFor="email">Correo</label>
          <br />
          <input id="email" name="email" type="email" required autoComplete="email" />{" "}
          <button type="submit">Enviarme un enlace</button>
          {params.e ? <p>Escribe tu correo.</p> : null}
        </form>
      )}
    </main>
  );
}
