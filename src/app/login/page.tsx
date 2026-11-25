import { Suspense } from "react";
import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-6">
      <div className="flex w-full max-w-sm flex-col gap-6">
        <h1 className="text-2xl font-semibold">Ingresar</h1>
        {/* useSearchParams lee datos del request: va dentro de Suspense */}
        <Suspense>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
