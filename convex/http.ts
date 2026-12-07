import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  HMAC_SIGNATURE_HEADER,
  HMAC_TIMESTAMP_HEADER,
  verifyHmacSignature,
} from "./lib/hmac";

const http = httpRouter();

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
}

/**
 * GET /api/n8n/overdue-loans
 * Called daily by n8n Workflow 02 (Overdue Reminders).
 * Authenticated via HMAC-SHA256 signature over `${timestamp}.GET:/api/n8n/overdue-loans`.
 */
http.route({
  path: "/api/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const verification = await verifyHmacSignature({
      secret: process.env.N8N_WEBHOOK_SECRET,
      rawBody: "GET:/api/n8n/overdue-loans",
      signatureHeader: request.headers.get(HMAC_SIGNATURE_HEADER),
      timestampHeader: request.headers.get(HMAC_TIMESTAMP_HEADER),
    });

    if (!verification.ok) {
      return jsonResponse(
        { error: "Unauthorized", reason: verification.reason },
        401
      );
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    const loans = await ctx.runQuery(internal.loans.getOverdueLoansInternal, {
      todayIso,
    });

    return jsonResponse({ date: todayIso, count: loans.length, loans }, 200);
  }),
});

/**
 * POST /api/n8n/reminder-status
 * Called by n8n Workflow 02 after dispatching an overdue reminder.
 * HMAC-verified and idempotent via `idempotencyKey`.
 */
http.route({
  path: "/api/n8n/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const verification = await verifyHmacSignature({
      secret: process.env.N8N_WEBHOOK_SECRET,
      rawBody,
      signatureHeader: request.headers.get(HMAC_SIGNATURE_HEADER),
      timestampHeader: request.headers.get(HMAC_TIMESTAMP_HEADER),
    });

    if (!verification.ok) {
      return jsonResponse(
        { error: "Unauthorized", reason: verification.reason },
        401
      );
    }

    let body: {
      idempotencyKey?: string;
      loanId?: string;
      channel?: string;
      status?: "sent" | "failed" | "skipped";
      summary?: string;
      workflowExecutionId?: string;
    };

    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    if (!body.idempotencyKey || !body.loanId) {
      return jsonResponse(
        { error: "Missing required fields: idempotencyKey, loanId" },
        400
      );
    }

    const result = await ctx.runMutation(
      internal.loans.recordAutomationEventInternal,
      {
        idempotencyKey: body.idempotencyKey,
        loanId: body.loanId as Id<"loans">,
        eventType: "overdue_reminder_sent",
        channel: body.channel ?? "n8n",
        status: body.status ?? "sent",
        summary: body.summary ?? "Overdue reminder dispatched",
        workflowExecutionId: body.workflowExecutionId,
      }
    );

    return jsonResponse(result, 200);
  }),
});

/**
 * POST /api/n8n/automation-events
 * Generic HMAC-verified idempotent callback used by Workflow 01 (request
 * notifications) and Workflow 03 (error workflow) to record visible status
 * on each loan.
 */
http.route({
  path: "/api/n8n/automation-events",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const rawBody = await request.text();
    const verification = await verifyHmacSignature({
      secret: process.env.N8N_WEBHOOK_SECRET,
      rawBody,
      signatureHeader: request.headers.get(HMAC_SIGNATURE_HEADER),
      timestampHeader: request.headers.get(HMAC_TIMESTAMP_HEADER),
    });

    if (!verification.ok) {
      return jsonResponse(
        { error: "Unauthorized", reason: verification.reason },
        401
      );
    }

    let body: {
      idempotencyKey?: string;
      loanId?: string;
      eventType?: "request_notification_sent" | "overdue_reminder_sent" | "workflow_error";
      channel?: string;
      status?: "sent" | "failed" | "skipped";
      summary?: string;
      workflowExecutionId?: string;
    };

    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON payload" }, 400);
    }

    if (!body.idempotencyKey || !body.loanId || !body.eventType) {
      return jsonResponse(
        { error: "Missing required fields: idempotencyKey, loanId, eventType" },
        400
      );
    }

    const result = await ctx.runMutation(
      internal.loans.recordAutomationEventInternal,
      {
        idempotencyKey: body.idempotencyKey,
        loanId: body.loanId as Id<"loans">,
        eventType: body.eventType,
        channel: body.channel ?? "n8n",
        status: body.status ?? "sent",
        summary: body.summary ?? "Automation event recorded",
        workflowExecutionId: body.workflowExecutionId,
      }
    );

    return jsonResponse(result, 200);
  }),
});

export default http;
