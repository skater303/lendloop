import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { requireAdminUser, requireUser } from "./lib/auth";
import {
  assertCanActOnLoanAsLender,
  assertValidLoanTransition,
  daysOverdue,
  hasOverlappingApprovedLoan,
  isLoanOverdue,
  validateDateRange,
} from "./lib/domain";
import {
  automationEventStatusValidator,
  automationEventTypeValidator,
} from "./schema";

async function hydrateLoans(ctx: QueryCtx, loans: Doc<"loans">[]) {
  const toolIds = Array.from(new Set(loans.map((l) => l.toolId)));
  const userIds = Array.from(
    new Set(loans.flatMap((l) => [l.ownerId, l.borrowerId]))
  );

  const [tools, users, eventsPerLoan] = await Promise.all([
    Promise.all(toolIds.map((id) => ctx.db.get(id))),
    Promise.all(userIds.map((id) => ctx.db.get(id))),
    Promise.all(
      loans.map((loan) =>
        ctx.db
          .query("automationEvents")
          .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
          .collect()
      )
    ),
  ]);

  const toolMap = new Map(
    tools.filter((t): t is NonNullable<typeof t> => t !== null).map((t) => [t._id, t])
  );
  const userMap = new Map(
    users.filter((u): u is NonNullable<typeof u> => u !== null).map((u) => [u._id, u])
  );

  const todayIso = new Date().toISOString().slice(0, 10);

  return loans.map((loan, idx) => {
    const tool = toolMap.get(loan.toolId);
    const owner = userMap.get(loan.ownerId);
    const borrower = userMap.get(loan.borrowerId);
    const recentEvents = eventsPerLoan[idx]
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 3)
      .map((e) => ({
        _id: e._id,
        eventType: e.eventType,
        channel: e.channel,
        status: e.status,
        summary: e.summary,
        createdAt: e.createdAt,
      }));

    return {
      _id: loan._id,
      toolId: loan.toolId,
      toolName: tool?.name ?? "Removed tool",
      toolCategory: tool?.category ?? "other",
      ownerName: owner?.name ?? "Neighbor",
      ownerTrustedLender: owner?.trustedLender ?? false,
      borrowerName: borrower?.name ?? "Neighbor",
      startDate: loan.startDate,
      endDate: loan.endDate,
      status: loan.status,
      isOverdue: isLoanOverdue(loan, todayIso),
      daysOverdue: isLoanOverdue(loan, todayIso)
        ? daysOverdue(loan.endDate, todayIso)
        : 0,
      notes: loan.notes,
      createdAt: loan.createdAt,
      returnedAt: loan.returnedAt,
      lastReminderSentAt: loan.lastReminderSentAt,
      reminderCount: loan.reminderCount,
      recentAutomation: recentEvents,
    };
  });
}

export const requestBorrow = mutation({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    endDate: v.string(),
    notes: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const borrower = await requireUser(ctx);
    const tool = await ctx.db.get(args.toolId);

    if (!tool || tool.status === "removed") {
      throw new ConvexError("NOT_FOUND: Tool is no longer available.");
    }
    if (tool.ownerId === borrower._id) {
      throw new ConvexError("VALIDATION_ERROR: You cannot borrow your own tool.");
    }

    try {
      validateDateRange(args.startDate, args.endDate);
    } catch (err) {
      throw new ConvexError((err as Error).message);
    }

    const existingLoans = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", tool._id))
      .collect();

    if (hasOverlappingApprovedLoan(existingLoans, args.startDate, args.endDate)) {
      throw new ConvexError(
        "CONFLICT: This tool is already booked for overlapping dates."
      );
    }

    const trimmedNotes = args.notes?.trim().slice(0, 240);
    const now = Date.now();

    const loanId = await ctx.db.insert("loans", {
      toolId: tool._id,
      ownerId: tool.ownerId,
      borrowerId: borrower._id,
      startDate: args.startDate,
      endDate: args.endDate,
      status: "pending",
      notes: trimmedNotes || undefined,
      createdAt: now,
      updatedAt: now,
      reminderCount: 0,
    });

    await ctx.scheduler.runAfter(0, internal.automation.dispatchLoanEvent, {
      loanId,
      eventType: "request_created",
    });

    return loanId;
  },
});

export const respondToRequest = mutation({
  args: {
    loanId: v.id("loans"),
    decision: v.union(v.literal("approved"), v.literal("declined")),
  },
  handler: async (ctx, args) => {
    const actor = await requireUser(ctx);
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError("NOT_FOUND: Borrow request does not exist.");
    }

    try {
      assertCanActOnLoanAsLender(actor, loan);
      assertValidLoanTransition(loan.status, args.decision);
    } catch (err) {
      throw new ConvexError((err as Error).message);
    }

    const now = Date.now();
    if (args.decision === "approved") {
      const existingLoans = await ctx.db
        .query("loans")
        .withIndex("by_tool", (q) => q.eq("toolId", loan.toolId))
        .collect();

      if (
        hasOverlappingApprovedLoan(
          existingLoans,
          loan.startDate,
          loan.endDate,
          loan._id
        )
      ) {
        throw new ConvexError(
          "CONFLICT: Another approved loan overlaps these dates."
        );
      }

      await ctx.db.patch(loan.toolId, { status: "on_loan", updatedAt: now });
    }

    await ctx.db.patch(loan._id, {
      status: args.decision,
      updatedAt: now,
    });

    await ctx.scheduler.runAfter(0, internal.automation.dispatchLoanEvent, {
      loanId: loan._id,
      eventType:
        args.decision === "approved" ? "request_approved" : "request_declined",
    });

    return { ok: true, status: args.decision };
  },
});

export const markReturned = mutation({
  args: {
    loanId: v.id("loans"),
  },
  handler: async (ctx, args) => {
    const actor = await requireUser(ctx);
    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError("NOT_FOUND: Loan record does not exist.");
    }

    try {
      assertCanActOnLoanAsLender(actor, loan);
      assertValidLoanTransition(loan.status, "returned");
    } catch (err) {
      throw new ConvexError((err as Error).message);
    }

    const now = Date.now();
    await ctx.db.patch(loan._id, {
      status: "returned",
      returnedAt: now,
      updatedAt: now,
    });

    // Mark tool available again unless another approved loan is still open
    const otherApproved = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) =>
        q.eq("toolId", loan.toolId).eq("status", "approved")
      )
      .collect();

    const tool = await ctx.db.get(loan.toolId);
    if (tool && tool.status !== "removed" && otherApproved.length === 0) {
      await ctx.db.patch(tool._id, { status: "available", updatedAt: now });
    }

    await ctx.scheduler.runAfter(0, internal.automation.dispatchLoanEvent, {
      loanId: loan._id,
      eventType: "loan_returned",
    });

    return { ok: true };
  },
});

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", user._id))
      .collect();

    loans.sort((a, b) => b.createdAt - a.createdAt);
    return await hydrateLoans(ctx, loans);
  },
});

export const incomingRequests = query({
  args: {},
  handler: async (ctx) => {
    const user = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", user._id))
      .collect();

    loans.sort((a, b) => b.createdAt - a.createdAt);
    return await hydrateLoans(ctx, loans);
  },
});

/** Admin-only view of every loan across the board. */
export const listAllLoansAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdminUser(ctx);
    const loans = await ctx.db.query("loans").collect();
    loans.sort((a, b) => b.createdAt - a.createdAt);
    return await hydrateLoans(ctx, loans);
  },
});

/**
 * Internal query used by `automation.dispatchLoanEvent` to build a
 * data-minimized notification payload (only the fields n8n actually needs).
 */
export const getLoanNotificationContextInternal = internalQuery({
  args: {
    loanId: v.id("loans"),
    eventType: v.union(
      v.literal("request_created"),
      v.literal("request_approved"),
      v.literal("request_declined"),
      v.literal("loan_returned")
    ),
  },
  handler: async (ctx, args) => {
    const loan = await ctx.db.get(args.loanId);
    if (!loan) return null;

    const [tool, owner, borrower] = await Promise.all([
      ctx.db.get(loan.toolId),
      ctx.db.get(loan.ownerId),
      ctx.db.get(loan.borrowerId),
    ]);

    if (!tool || !owner || !borrower) return null;

    // Data minimization: send ONLY the single recipient who needs to be notified
    const notifyOwner = args.eventType === "request_created";
    const recipient = notifyOwner ? owner : borrower;

    return {
      loanId: loan._id,
      eventType: args.eventType,
      status: loan.status,
      toolName: tool.name,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipientRole: notifyOwner ? "lender" : "borrower",
      recipientName: recipient.name,
      recipientEmail: recipient.email,
      counterpartyName: notifyOwner ? borrower.name : owner.name,
    };
  },
});

/**
 * Internal query for n8n's daily overdue-reminder HTTP endpoint.
 * Returns only minimal fields needed to notify borrowers of overdue tools.
 */
export const getOverdueLoansInternal = internalQuery({
  args: {
    todayIso: v.string(),
  },
  handler: async (ctx, args) => {
    const approvedLoans = await ctx.db
      .query("loans")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .collect();

    const overdue = approvedLoans.filter((loan) =>
      isLoanOverdue(loan, args.todayIso)
    );

    const results = await Promise.all(
      overdue.map(async (loan) => {
        const [tool, borrower] = await Promise.all([
          ctx.db.get(loan.toolId),
          ctx.db.get(loan.borrowerId),
        ]);
        if (!tool || !borrower) return null;

        const idempotencyKey = `overdue:${loan._id}:${args.todayIso}`;
        const alreadySentToday = await ctx.db
          .query("automationEvents")
          .withIndex("by_idempotency_key", (q) =>
            q.eq("idempotencyKey", idempotencyKey)
          )
          .unique();

        return {
          loanId: loan._id,
          toolName: tool.name,
          dueDate: loan.endDate,
          daysOverdue: daysOverdue(loan.endDate, args.todayIso),
          borrowerName: borrower.name,
          borrowerEmail: borrower.email,
          reminderDateKey: args.todayIso,
          idempotencyKey,
          alreadyRemindedToday: alreadySentToday !== null,
        };
      })
    );

    return results.filter(
      (item): item is NonNullable<typeof item> =>
        item !== null && !item.alreadyRemindedToday
    );
  },
});

/**
 * Idempotent internal write-back for both n8n workflows and error workflow.
 * Duplicate `idempotencyKey` retries return `{ duplicate: true }` without
 * inserting extra events or double-incrementing `reminderCount`.
 */
export const recordAutomationEventInternal = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.id("loans"),
    eventType: automationEventTypeValidator,
    channel: v.string(),
    status: automationEventStatusValidator,
    summary: v.string(),
    workflowExecutionId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_idempotency_key", (q) =>
        q.eq("idempotencyKey", args.idempotencyKey)
      )
      .unique();

    if (existing) {
      return { ok: true, duplicate: true, eventId: existing._id };
    }

    const loan = await ctx.db.get(args.loanId);
    if (!loan) {
      throw new ConvexError("NOT_FOUND: Target loan does not exist.");
    }

    const now = Date.now();
    const eventId = await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId: args.loanId,
      eventType: args.eventType,
      channel: args.channel.slice(0, 64),
      status: args.status,
      summary: args.summary.slice(0, 240),
      workflowExecutionId: args.workflowExecutionId?.slice(0, 128),
      createdAt: now,
    });

    if (args.eventType === "overdue_reminder_sent" && args.status === "sent") {
      await ctx.db.patch(loan._id, {
        lastReminderSentAt: now,
        reminderCount: loan.reminderCount + 1,
        updatedAt: now,
      });
    }

    return { ok: true, duplicate: false, eventId };
  },
});
