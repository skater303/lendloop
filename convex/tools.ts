import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { requireAdminUser, requireUser } from "./lib/auth";
import {
  assertCanEditOwnToolOnly,
  assertCanManageTool,
  projectPublicTool,
  validateToolInput,
} from "./lib/domain";
import { toolCategoryValidator, toolConditionValidator } from "./schema";

/**
 * PUBLIC read-only catalog for signed-out visitors.
 * Enforces strict data minimization: returns ONLY {_id, name, category}
 * for currently available tools — never owner identity, emails, or descriptions.
 */
export const listPublicAvailable = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_status", (q) => q.eq("status", "available"))
      .collect();

    return tools
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((tool) => projectPublicTool(tool));
  },
});

/**
 * AUTHENTICATED catalog: all active tools with availability, owner display name,
 * and Trusted Lender badge. Supports optional server-side category filtering.
 */
export const listAllForMembers = query({
  args: {
    category: v.optional(toolCategoryValidator),
  },
  handler: async (ctx, args) => {
    const currentUser = await requireUser(ctx);

    const tools = args.category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category_status", (q) =>
            q.eq("category", args.category!)
          )
          .collect()
      : await ctx.db.query("tools").collect();

    const activeTools = tools
      .filter((t) => t.status !== "removed")
      .sort((a, b) => b.createdAt - a.createdAt);

    const ownerIds = Array.from(new Set(activeTools.map((t) => t.ownerId)));
    const owners = await Promise.all(ownerIds.map((id) => ctx.db.get(id)));
    const ownerMap = new Map(
      owners.filter((u): u is NonNullable<typeof u> => u !== null).map((u) => [u._id, u])
    );

    return activeTools.map((tool) => {
      const owner = ownerMap.get(tool.ownerId);
      return {
        _id: tool._id,
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
        status: tool.status,
        createdAt: tool.createdAt,
        isOwnTool: tool.ownerId === currentUser._id,
        ownerName: owner?.name ?? "Neighbor",
        ownerTrustedLender: owner?.trustedLender ?? false,
      };
    });
  },
});

export const listMyTools = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .collect();

    return tools
      .filter((t) => t.status !== "removed")
      .sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const createTool = mutation({
  args: {
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const clean = validateToolInput({
      name: args.name,
      description: args.description,
    });
    const now = Date.now();

    return await ctx.db.insert("tools", {
      ownerId: user._id,
      name: clean.name,
      category: args.category,
      condition: args.condition,
      description: clean.description,
      status: "available",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateTool = mutation({
  args: {
    toolId: v.id("tools"),
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool || tool.status === "removed") {
      throw new ConvexError("NOT_FOUND: Tool listing does not exist.");
    }

    // Strict RBAC: only the listing owner can edit their own tool
    try {
      assertCanEditOwnToolOnly(user, tool);
    } catch (err) {
      throw new ConvexError((err as Error).message);
    }

    const clean = validateToolInput({
      name: args.name,
      description: args.description,
    });

    await ctx.db.patch(tool._id, {
      name: clean.name,
      category: args.category,
      condition: args.condition,
      description: clean.description,
      updatedAt: Date.now(),
    });

    return { ok: true };
  },
});

export const deleteTool = mutation({
  args: {
    toolId: v.id("tools"),
  },
  handler: async (ctx, args) => {
    const user = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool || tool.status === "removed") {
      throw new ConvexError("NOT_FOUND: Tool listing does not exist.");
    }

    // Strict RBAC: owner OR admin may remove a listing
    try {
      assertCanManageTool(user, tool);
    } catch (err) {
      throw new ConvexError((err as Error).message);
    }

    const activeLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) =>
        q.eq("toolId", tool._id).eq("status", "approved")
      )
      .collect();

    if (activeLoans.length > 0 && user.role !== "admin") {
      throw new ConvexError(
        "CONFLICT: Cannot delete a listing while it has an active approved loan."
      );
    }

    const now = Date.now();
    await ctx.db.patch(tool._id, {
      status: "removed",
      updatedAt: now,
    });

    // Decline any lingering pending requests cleanly
    const pendingLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) =>
        q.eq("toolId", tool._id).eq("status", "pending")
      )
      .collect();
    for (const loan of pendingLoans) {
      await ctx.db.patch(loan._id, { status: "declined", updatedAt: now });
    }

    if (user.role === "admin" && tool.ownerId !== user._id) {
      await ctx.db.insert("auditLogs", {
        actorId: user._id,
        action: "admin_remove_tool",
        targetType: "tool",
        targetId: tool._id,
        detail: `Admin ${user.name} removed listing "${tool.name}"`,
        createdAt: now,
      });
    }

    return { ok: true };
  },
});

/** Dedicated admin-only moderation mutation (explicitly guarded via requireAdminUser). */
export const adminRemoveTool = mutation({
  args: {
    toolId: v.id("tools"),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const admin = await requireAdminUser(ctx);
    const tool = await ctx.db.get(args.toolId);
    if (!tool || tool.status === "removed") {
      throw new ConvexError("NOT_FOUND: Tool listing does not exist.");
    }

    const now = Date.now();
    await ctx.db.patch(tool._id, {
      status: "removed",
      updatedAt: now,
    });

    const pendingLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) =>
        q.eq("toolId", tool._id).eq("status", "pending")
      )
      .collect();
    for (const loan of pendingLoans) {
      await ctx.db.patch(loan._id, { status: "declined", updatedAt: now });
    }

    await ctx.db.insert("auditLogs", {
      actorId: admin._id,
      action: "admin_remove_tool",
      targetType: "tool",
      targetId: tool._id,
      detail: `Admin ${admin.name} removed "${tool.name}"${args.reason ? `: ${args.reason}` : ""}`,
      createdAt: now,
    });

    return { ok: true };
  },
});
