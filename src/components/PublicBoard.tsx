"use client";

import { SignInButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { Lock, ShieldCheck, Wrench } from "lucide-react";
import { api } from "@convex/_generated/api";
import { categoryLabel } from "@/lib/constants";

export function PublicBoard() {
  const publicTools = useQuery(api.tools.listPublicAvailable);

  return (
    <div className="min-h-screen bg-[#f8f7f4] text-stone-900">
      <header className="border-b border-stone-200 bg-white/80 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-800 text-white">
              <Wrench className="h-4 w-4" />
            </div>
            <div>
              <span className="text-lg font-semibold tracking-tight text-stone-900">
                LendLoop
              </span>
              <p className="text-xs text-stone-500">
                Neighborhood Tool Lending Board
              </p>
            </div>
          </div>

          <SignInButton mode="modal">
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-emerald-900"
            >
              <Lock className="h-3.5 w-3.5" />
              Sign in to lend or borrow
            </button>
          </SignInButton>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-12">
        <section className="mb-10 max-w-2xl">
          <p className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-900">
            <ShieldCheck className="h-3.5 w-3.5" />
            Privacy-first neighborhood sharing
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-stone-900 sm:text-4xl">
            Borrow what you need. Lend what you don&apos;t.
          </h1>
          <p className="mt-3 text-base leading-relaxed text-stone-600">
            Browse available neighborhood tools below. Owner details, loan
            requests, and lending history stay private until you sign in.
          </p>
          <div className="mt-6">
            <SignInButton mode="modal">
              <button
                type="button"
                className="inline-flex items-center gap-2 rounded-lg bg-stone-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-stone-800"
              >
                Sign in to lend or borrow
              </button>
            </SignInButton>
          </div>
        </section>

        <section
          aria-labelledby="available-tools-heading"
          className="rounded-xl border border-stone-200 bg-white shadow-xs"
        >
          <div className="flex items-center justify-between border-b border-stone-200 px-6 py-4">
            <div>
              <h2
                id="available-tools-heading"
                className="text-base font-semibold text-stone-900"
              >
                Available tools right now
              </h2>
              <p className="text-xs text-stone-500">
                Read-only public view · Name and category only (no owner details)
              </p>
            </div>
            <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700">
              {publicTools === undefined ? "Loading…" : `${publicTools.length} available`}
            </span>
          </div>

          {publicTools === undefined ? (
            <div className="p-8 text-center text-sm text-stone-500">
              Loading available tools from Convex…
            </div>
          ) : publicTools.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-medium text-stone-700">
                No tools listed yet.
              </p>
              <p className="mt-1 text-xs text-stone-500">
                Sign in to list the first tool in your neighborhood.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-stone-100">
              {publicTools.map((tool) => (
                <li
                  key={tool._id}
                  className="flex items-center justify-between px-6 py-3.5"
                >
                  <span className="text-sm font-medium text-stone-900">
                    {tool.name}
                  </span>
                  <span className="rounded-md bg-stone-100 px-2.5 py-1 text-xs font-medium text-stone-700">
                    {categoryLabel(tool.category)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
