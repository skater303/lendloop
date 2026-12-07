"use client";

import type { ReactNode } from "react";
import { useMemo } from "react";
import { ClerkProvider, useAuth } from "@clerk/nextjs";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
const clerkPublishableKey = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;

export function isBackendConfigured(): boolean {
  return Boolean(
    convexUrl &&
      !convexUrl.includes("your-deployment") &&
      clerkPublishableKey &&
      !clerkPublishableKey.includes("replace_me")
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const convex = useMemo(() => {
    if (!convexUrl || convexUrl.includes("your-deployment")) {
      return null;
    }
    return new ConvexReactClient(convexUrl);
  }, []);

  if (!clerkPublishableKey || clerkPublishableKey.includes("replace_me") || !convex) {
    return <>{children}</>;
  }

  return (
    <ClerkProvider publishableKey={clerkPublishableKey}>
      <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
        {children}
      </ConvexProviderWithClerk>
    </ClerkProvider>
  );
}
