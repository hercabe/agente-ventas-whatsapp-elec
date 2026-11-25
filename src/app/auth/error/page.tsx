import Link from "next/link";

export default function AuthErrorPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <h1 className="text-2xl font-semibold">No pudimos verificar tu link</h1>
      <p className="text-zinc-600 dark:text-zinc-400">Puede haber expirado o ya haberse usado.</p>
      <Link href="/login" className="font-medium text-green-600 hover:underline">
        Volver a ingresar
      </Link>
    </main>
  );
}
