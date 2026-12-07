import { describe, expect, it } from "vitest";
import {
  assertCanActOnLoanAsLender,
  assertCanManageTool,
  assertIsAdmin,
  projectPublicTool,
  validateDateRange,
  hasOverlappingApprovedLoan,
  assertValidLoanTransition,
  recordIdempotentAutomationEvent,
  type DomainLoan,
  type DomainTool,
  type DomainUser,
  type AutomationEventRecord,
} from "../convex/lib/domain";

const alice: DomainUser = {
  _id: "user_alice",
  clerkId: "clerk_alice",
  email: "alice@example.com",
  name: "Alice Neighbor",
  role: "user",
  trustedLender: false,
};

const bob: DomainUser = {
  _id: "user_bob",
  clerkId: "clerk_bob",
  email: "bob@example.com",
  name: "Bob Borrower",
  role: "user",
  trustedLender: false,
};

const adminUser: DomainUser = {
  _id: "user_admin",
  clerkId: "clerk_admin",
  email: "admin@lendloop.local",
  name: "Neighborhood Admin",
  role: "admin",
  trustedLender: true,
};

const drillTool: DomainTool = {
  _id: "tool_1",
  ownerId: alice._id,
  name: "Cordless Hammer Drill",
  category: "power_tools",
  condition: "like_new",
  description: "18V brushless drill with 2 batteries",
  status: "available",
};

describe("Data minimization on public tool board", () => {
  it("projects strictly name and category with zero owner PII or description", () => {
    const projected = projectPublicTool(drillTool);

    expect(projected).toEqual({
      _id: "tool_1",
      name: "Cordless Hammer Drill",
      category: "power_tools",
    });
    expect(Object.keys(projected).sort()).toEqual(["_id", "category", "name"]);
    expect("ownerId" in projected).toBe(false);
    expect("description" in projected).toBe(false);
    expect("condition" in projected).toBe(false);
  });
});

describe("RBAC enforcement (server-side domain guards)", () => {
  it("allows owner and admin to manage a listing, but rejects other users", () => {
    expect(() => assertCanManageTool(alice, drillTool)).not.toThrow();
    expect(() => assertCanManageTool(adminUser, drillTool)).not.toThrow();
    expect(() => assertCanManageTool(bob, drillTool)).toThrow(/FORBIDDEN/);
  });

  it("allows only admin to perform admin-only operations (remove any listing / mark Trusted Lender / view all loans)", () => {
    expect(() => assertIsAdmin(adminUser)).not.toThrow();
    expect(() => assertIsAdmin(alice)).toThrow(/FORBIDDEN/);
    expect(() => assertIsAdmin(bob)).toThrow(/FORBIDDEN/);
  });

  it("allows only the tool lender (or admin) to approve/decline/return a loan", () => {
    const loan: DomainLoan = {
      _id: "loan_1",
      toolId: drillTool._id,
      ownerId: alice._id,
      borrowerId: bob._id,
      startDate: "2026-12-10",
      endDate: "2026-12-12",
      status: "pending",
    };

    expect(() => assertCanActOnLoanAsLender(alice, loan)).not.toThrow();
    expect(() => assertCanActOnLoanAsLender(adminUser, loan)).not.toThrow();
    expect(() => assertCanActOnLoanAsLender(bob, loan)).toThrow(/FORBIDDEN/);
  });
});

describe("Loan validation and state transitions", () => {
  it("validates ISO date ranges and rejects inverted ranges", () => {
    expect(() => validateDateRange("2026-12-10", "2026-12-12")).not.toThrow();
    expect(() => validateDateRange("2026-12-10", "2026-12-10")).not.toThrow();
    expect(() => validateDateRange("2026-12-14", "2026-12-12")).toThrow(/INVALID_DATE_RANGE/);
    expect(() => validateDateRange("not-a-date", "2026-12-12")).toThrow(/INVALID_DATE_FORMAT/);
  });

  it("detects overlapping approved loans accurately", () => {
    const existing: DomainLoan[] = [
      {
        _id: "loan_approved",
        toolId: "tool_1",
        ownerId: alice._id,
        borrowerId: bob._id,
        startDate: "2026-12-10",
        endDate: "2026-12-15",
        status: "approved",
      },
      {
        _id: "loan_declined",
        toolId: "tool_1",
        ownerId: alice._id,
        borrowerId: bob._id,
        startDate: "2026-12-20",
        endDate: "2026-12-22",
        status: "declined",
      },
    ];

    expect(hasOverlappingApprovedLoan(existing, "2026-12-14", "2026-12-18")).toBe(true);
    expect(hasOverlappingApprovedLoan(existing, "2026-12-16", "2026-12-19")).toBe(false);
    expect(hasOverlappingApprovedLoan(existing, "2026-12-20", "2026-12-22")).toBe(false);
  });

  it("enforces valid loan status transitions", () => {
    expect(() => assertValidLoanTransition("pending", "approved")).not.toThrow();
    expect(() => assertValidLoanTransition("pending", "declined")).not.toThrow();
    expect(() => assertValidLoanTransition("approved", "returned")).not.toThrow();
    expect(() => assertValidLoanTransition("declined", "returned")).toThrow(/INVALID_TRANSITION/);
    expect(() => assertValidLoanTransition("returned", "approved")).toThrow(/INVALID_TRANSITION/);
  });
});

describe("Idempotent automation write-backs", () => {
  it("inserts once and ignores duplicate retries with the same idempotencyKey", () => {
    const store: AutomationEventRecord[] = [];

    const first = recordIdempotentAutomationEvent(store, {
      idempotencyKey: "overdue:loan_1:2026-12-16",
      loanId: "loan_1",
      eventType: "overdue_reminder_sent",
      channel: "mock_log",
      status: "sent",
      summary: "Overdue reminder sent to borrower",
      createdAt: 1_760_000_000_000,
    });

    const retry = recordIdempotentAutomationEvent(store, {
      idempotencyKey: "overdue:loan_1:2026-12-16",
      loanId: "loan_1",
      eventType: "overdue_reminder_sent",
      channel: "mock_log",
      status: "sent",
      summary: "Overdue reminder sent to borrower",
      createdAt: 1_760_000_005_000,
    });

    expect(first.duplicate).toBe(false);
    expect(retry.duplicate).toBe(true);
    expect(store).toHaveLength(1);
  });
});
