import { signout } from "@/app/login/actions";

export default function SinAccesoPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">Tu usuario no tiene acceso</h1>
      <p className="max-w-md text-zinc-600 dark:text-zinc-400">
        Tu cuenta no pertenece a ningún espacio de trabajo. Pedile al administrador que te invite.
      </p>
      <form action={signout}>
        <button className="rounded-md border border-zinc-300 px-4 py-2 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800">
          Salir
        </button>
      </form>
    </main>
  );
}
