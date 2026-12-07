import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getOptionalUser, requireAdminUser } from "./lib/auth";

/**
 * Syncs the authenticated Clerk user into Convex.
 * Role assignment is strictly server-controlled:
 *   - New users default to "user".
 *   - Admin role is granted ONLY if Clerk's signed JWT template explicitly includes
 *     a verified `role: "admin"` claim (from Clerk publicMetadata), or via the
 *     internal CLI mutation `users:setRoleInternal`.
 */
export const ensureCurrentUser = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new ConvexError("UNAUTHENTICATED: Sign in required.");
    }

    const now = Date.now();
    const jwtRole = (identity as Record<string, unknown>).role === "admin" ? "admin" : "user";
    const email = identity.email ?? "";
    const name =
      identity.name ??
      identity.nickname ??
      (email ? email.split("@")[0] : "Neighbor");

    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_id", (q) => q.eq("clerkId", identity.subject))
      .unique();

    if (existing) {
      const nextRole = jwtRole === "admin" ? "admin" : existing.role;
      await ctx.db.patch(existing._id, {
        email: email || existing.email,
        name: name || existing.name,
        role: nextRole,
        updatedAt: now,
      });
      return existing._id;
    }

    return await ctx.db.insert("users", {
      clerkId: identity.subject,
      email,
      name,
      role: jwtRole,
      trustedLender: false,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getOptionalUser(ctx);
    if (!user) return null;

    return {
      _id: user._id,
      name: user.name,
      email: user.email,
      role: user.role,
      trustedLender: user.trustedLender,
    };
  },
});

/** Admin-only directory for toggling Trusted Lender status. */
export const listUsersAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdminUser(ctx);
    const users = await ctx.db.query("users").collect();
    return users
      .map((u) => ({
        _id: u._id,
        name: u.name,
        email: u.email,
        role: u.role,
        trustedLender: u.trustedLender,
        createdAt: u.createdAt,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

/** Admin-only mutation: mark or unmark a lender as "Trusted Lender". */
export const setTrustedLender = mutation({
  args: {
    targetUserId: v.id("users"),
    trusted: v.boolean(),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdminUser(ctx);
    const target = await ctx.db.get(args.targetUserId);
    if (!target) {
      throw new ConvexError("NOT_FOUND: User does not exist.");
    }

    const now = Date.now();
    await ctx.db.patch(target._id, {
      trustedLender: args.trusted,
      updatedAt: now,
    });

    await ctx.db.insert("auditLogs", {
      actorId: admin._id,
      action: args.trusted ? "grant_trusted_lender" : "revoke_trusted_lender",
      targetType: "user",
      targetId: target._id,
      detail: `${admin.name} set trustedLender=${String(args.trusted)} for ${target.name}`,
      createdAt: now,
    });

    return { ok: true, trustedLender: args.trusted };
  },
});

/**
 * Internal-only CLI bootstrap helper so operators can promote an admin without
 * exposing a public privilege-escalation endpoint:
 *   npx convex run users:setRoleInternal '{"clerkId":"user_...","role":"admin"}'
 */
export const setRoleInternal = internalMutation({
  args: {
    clerkId: v.string(),
    role: v.union(v.literal("user"), v.literal("admin")),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerk_id", (q) => q.eq("clerkId", args.clerkId))
      .unique();
    if (!user) {
      throw new ConvexError(`User with clerkId ${args.clerkId} not found.`);
    }
    await ctx.db.patch(user._id, {
      role: args.role,
      updatedAt: Date.now(),
    });
    return { ok: true, userId: user._id, role: args.role };
  },
});
