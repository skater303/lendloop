import { ShieldCheck, Wrench } from "lucide-react";

export function SetupNotice() {
  return (
    <div className="min-h-screen bg-[#f8f7f4] text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-800 text-white">
              <Wrench className="h-4 w-4" />
            </div>
            <div>
              <span className="text-lg font-semibold tracking-tight">LendLoop</span>
              <p className="text-xs text-stone-500">
                Borrow what you need. Lend what you don&apos;t.
              </p>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-12">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-6">
          <div className="flex items-center gap-2 text-amber-900">
            <ShieldCheck className="h-5 w-5" />
            <h1 className="text-base font-semibold">
              Environment configuration required
            </h1>
          </div>
          <p className="mt-2 text-sm text-amber-900/90">
            Authentication and backend queries are strictly enforced through Clerk
            and Convex (no client-side auth bypass). Copy{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5">.env.example</code>{" "}
            to <code className="rounded bg-amber-100 px-1.5 py-0.5">.env.local</code>,
            set your Clerk and Convex keys, and run{" "}
            <code className="rounded bg-amber-100 px-1.5 py-0.5">npx convex dev</code>.
          </p>
        </div>
      </main>
    </div>
  );
}
