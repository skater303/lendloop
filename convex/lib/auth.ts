import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";

type AuthCtx = QueryCtx | MutationCtx;

/**
 * Loads the currently authenticated Convex user doc from the verified Clerk JWT.
 * Returns null if unauthenticated or not yet synced.
 */
export async function getOptionalUser(ctx: AuthCtx): Promise<Doc<"users"> | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    return null;
  }

  return await ctx.db
    .query("users")
    .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
    .unique();
}

/**
 * Enforces authentication on server-side Convex queries and mutations.
 * Never trusts client-passed userIds or roles.
 */
export async function requireUser(ctx: AuthCtx): Promise<Doc<"users">> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError("UNAUTHENTICATED: Sign in to perform this action.");
  }

  const user = await ctx.db
    .query("users")
    .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
    .unique();

  if (!user) {
    throw new ConvexError(
      "USER_NOT_PROVISIONED: Account sync pending. Refresh and try again."
    );
  }

  return user;
}

/**
 * Enforces admin RBAC strictly inside Convex server functions.
 */
export async function requireAdminUser(ctx: AuthCtx): Promise<Doc<"users">> {
  const user = await requireUser(ctx);
  if (user.role !== "admin") {
    throw new ConvexError("FORBIDDEN: Admin privileges required.");
  }
  return user;
}
