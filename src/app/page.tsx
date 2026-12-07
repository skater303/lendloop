"use client";

import { SignedIn, SignedOut } from "@clerk/nextjs";
import { AuthenticatedApp } from "@/components/AuthenticatedApp";
import { PublicBoard } from "@/components/PublicBoard";
import { SetupNotice } from "@/components/SetupNotice";
import { isBackendConfigured } from "@/components/providers";

export default function HomePage() {
  if (!isBackendConfigured()) {
    return <SetupNotice />;
  }

  return (
    <>
      <SignedOut>
        <PublicBoard />
      </SignedOut>
      <SignedIn>
        <AuthenticatedApp />
      </SignedIn>
    </>
  );
}
