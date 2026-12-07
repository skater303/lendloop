/**
 * Pure server-side domain rules, RBAC assertions, data-minimization projections,
 * date validation, loan state machine, and idempotency logic.
 *
 * Kept free of Convex runtime globals so every rule can be enforced inside
 * Convex queries/mutations AND directly verified in Vitest unit tests.
 */

export type UserRole = "user" | "admin";
export type ToolCategory =
  | "power_tools"
  | "garden"
  | "kitchen"
  | "camping"
  | "automotive"
  | "other";
export type ToolCondition = "like_new" | "good" | "fair";
export type ToolStatus = "available" | "on_loan" | "removed";
export type LoanStatus = "pending" | "approved" | "declined" | "returned";

export interface DomainUser {
  _id: string;
  clerkId: string;
  email: string;
  name: string;
  role: UserRole;
  trustedLender: boolean;
}

export interface DomainTool {
  _id: string;
  ownerId: string;
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
  status: ToolStatus;
}

export interface DomainLoan {
  _id: string;
  toolId: string;
  ownerId: string;
  borrowerId: string;
  startDate: string;
  endDate: string;
  status: LoanStatus;
}

export interface PublicToolProjection {
  _id: string;
  name: string;
  category: ToolCategory;
}

export interface AutomationEventRecord {
  idempotencyKey: string;
  loanId: string;
  eventType: "request_notification_sent" | "overdue_reminder_sent" | "workflow_error";
  channel: string;
  status: "sent" | "failed" | "skipped";
  summary: string;
  workflowExecutionId?: string;
  createdAt: number;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Strict data-minimization projection for the public landing page.
 * Returns ONLY tool ID, name, and category — never owner identity or descriptions.
 */
export function projectPublicTool(tool: DomainTool): PublicToolProjection {
  return {
    _id: tool._id,
    name: tool.name,
    category: tool.category,
  };
}

export function assertIsAdmin(user: DomainUser): void {
  if (user.role !== "admin") {
    throw new Error("FORBIDDEN: Admin role is required for this operation.");
  }
}

export function assertCanManageTool(user: DomainUser, tool: DomainTool): void {
  if (user.role === "admin" || tool.ownerId === user._id) {
    return;
  }
  throw new Error("FORBIDDEN: Only the tool owner or an admin can modify this listing.");
}

export function assertCanEditOwnToolOnly(user: DomainUser, tool: DomainTool): void {
  if (tool.ownerId === user._id) {
    return;
  }
  throw new Error("FORBIDDEN: Only the tool owner can edit this listing.");
}

export function assertCanActOnLoanAsLender(user: DomainUser, loan: DomainLoan): void {
  if (user.role === "admin" || loan.ownerId === user._id) {
    return;
  }
  throw new Error("FORBIDDEN: Only the tool owner or an admin can act on this borrow request.");
}

export function validateToolInput(input: {
  name: string;
  description: string;
}): { name: string; description: string } {
  const name = input.name.trim();
  const description = input.description.trim();

  if (name.length < 2 || name.length > 80) {
    throw new Error("VALIDATION_ERROR: Tool name must be between 2 and 80 characters.");
  }
  if (description.length < 5 || description.length > 400) {
    throw new Error("VALIDATION_ERROR: Description must be between 5 and 400 characters.");
  }
  return { name, description };
}

export function validateDateRange(startDate: string, endDate: string): void {
  if (!ISO_DATE_RE.test(startDate) || !ISO_DATE_RE.test(endDate)) {
    throw new Error("INVALID_DATE_FORMAT: Dates must use YYYY-MM-DD format.");
  }

  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    throw new Error("INVALID_DATE_FORMAT: Invalid calendar date.");
  }
  if (endMs < startMs) {
    throw new Error("INVALID_DATE_RANGE: Return date must be on or after start date.");
  }

  const maxDurationDays = 60;
  const durationDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
  if (durationDays > maxDurationDays) {
    throw new Error("INVALID_DATE_RANGE: Maximum borrow period is 60 days.");
  }
}

export function hasOverlappingApprovedLoan(
  existingLoans: DomainLoan[],
  startDate: string,
  endDate: string,
  ignoreLoanId?: string
): boolean {
  return existingLoans.some((loan) => {
    if (loan.status !== "approved") return false;
    if (ignoreLoanId && loan._id === ignoreLoanId) return false;
    // Inclusive YYYY-MM-DD interval overlap
    return startDate <= loan.endDate && endDate >= loan.startDate;
  });
}

const ALLOWED_TRANSITIONS: Record<LoanStatus, LoanStatus[]> = {
  pending: ["approved", "declined"],
  approved: ["returned"],
  declined: [],
  returned: [],
};

export function assertValidLoanTransition(from: LoanStatus, to: LoanStatus): void {
  if (!ALLOWED_TRANSITIONS[from].includes(to)) {
    throw new Error(`INVALID_TRANSITION: Cannot transition loan from "${from}" to "${to}".`);
  }
}

export function isLoanOverdue(loan: Pick<DomainLoan, "status" | "endDate">, todayIso: string): boolean {
  return loan.status === "approved" && loan.endDate < todayIso;
}

export function daysOverdue(endDate: string, todayIso: string): number {
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  if (Number.isNaN(endMs) || Number.isNaN(todayMs) || todayMs <= endMs) {
    return 0;
  }
  return Math.floor((todayMs - endMs) / (1000 * 60 * 60 * 24));
}

export function recordIdempotentAutomationEvent(
  existingEvents: AutomationEventRecord[],
  incoming: AutomationEventRecord
): { duplicate: boolean; event: AutomationEventRecord } {
  const found = existingEvents.find((e) => e.idempotencyKey === incoming.idempotencyKey);
  if (found) {
    return { duplicate: true, event: found };
  }
  existingEvents.push(incoming);
  return { duplicate: false, event: incoming };
}
