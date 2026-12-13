import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";

async function deleteAccount(formData: FormData) {
  "use server";
  if (formData.get("confirm") !== "BORRAR") redirect("/cuenta?e=confirm");
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("delete_my_account");
  if (error) redirect("/cuenta?e=1");
  await supabase.auth.signOut();
  redirect("/?borrada=1");
}

export default async function Account({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const params = await searchParams;
  return (
    <main>
      <h1>Mi cuenta</h1>
      <h2>Borrar mi cuenta y todos mis datos</h2>
      <p>
        Se borran de inmediato tu usuario, tus lecturas, eventos, anotaciones y consentimientos. Las
        copias de seguridad cifradas se eliminan solas en un máximo de 28 días. Esto no se puede
        deshacer.
      </p>
      <form action={deleteAccount}>
        <label htmlFor="confirm">Escribe BORRAR para confirmar</label>
        <br />
        <input id="confirm" name="confirm" autoComplete="off" />{" "}
        <button type="submit">Borrar todo</button>
      </form>
      {params.e ? <p>No se pudo borrar. Revisa la confirmación e intenta de nuevo.</p> : null}
    </main>
  );
}
