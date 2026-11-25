import { SetPasswordForm } from "./form";

export default function SetPasswordPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <h1 className="text-2xl font-semibold">Definí tu contraseña</h1>
        <SetPasswordForm />
      </div>
    </main>
  );
}
