import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const toolCategoryValidator = v.union(
  v.literal("power_tools"),
  v.literal("garden"),
  v.literal("kitchen"),
  v.literal("camping"),
  v.literal("automotive"),
  v.literal("other")
);

export const toolConditionValidator = v.union(
  v.literal("like_new"),
  v.literal("good"),
  v.literal("fair")
);

export const toolStatusValidator = v.union(
  v.literal("available"),
  v.literal("on_loan"),
  v.literal("removed")
);

export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("returned")
);

export const userRoleValidator = v.union(v.literal("user"), v.literal("admin"));

export const automationEventTypeValidator = v.union(
  v.literal("request_notification_sent"),
  v.literal("overdue_reminder_sent"),
  v.literal("workflow_error")
);

export const automationEventStatusValidator = v.union(
  v.literal("sent"),
  v.literal("failed"),
  v.literal("skipped")
);

export default defineSchema({
  users: defineTable({
    clerkId: v.string(),
    email: v.string(),
    name: v.string(),
    role: userRoleValidator,
    trustedLender: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_clerk_id", ["clerkId"])
    .index("by_role", ["role"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: toolCategoryValidator,
    condition: toolConditionValidator,
    description: v.string(),
    status: toolStatusValidator,
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_status", ["status"])
    .index("by_category_status", ["category", "status"]),

  loans: defineTable({
    toolId: v.id("tools"),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    startDate: v.string(), // YYYY-MM-DD
    endDate: v.string(), // YYYY-MM-DD
    status: loanStatusValidator,
    notes: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    returnedAt: v.optional(v.number()),
    lastReminderSentAt: v.optional(v.number()),
    reminderCount: v.number(),
  })
    .index("by_tool", ["toolId"])
    .index("by_owner", ["ownerId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_status", ["status"])
    .index("by_tool_status", ["toolId", "status"]),

  automationEvents: defineTable({
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    eventType: automationEventTypeValidator,
    channel: v.string(),
    status: automationEventStatusValidator,
    summary: v.string(),
    workflowExecutionId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_idempotency_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"]),

  auditLogs: defineTable({
    actorId: v.id("users"),
    action: v.string(),
    targetType: v.union(v.literal("tool"), v.literal("user"), v.literal("loan")),
    targetId: v.string(),
    detail: v.string(),
    createdAt: v.number(),
  }).index("by_created_at", ["createdAt"]),
});
