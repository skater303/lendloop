import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  HMAC_EVENT_ID_HEADER,
  HMAC_SIGNATURE_HEADER,
  HMAC_TIMESTAMP_HEADER,
  signHmacPayload,
} from "./lib/hmac";

/**
 * Outbound Convex -> n8n webhook dispatcher.
 * Signs every payload with HMAC-SHA256 + timestamp using `N8N_WEBHOOK_SECRET`
 * from Convex environment variables. Never logs secrets.
 */
export const dispatchLoanEvent = internalAction({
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
    const context = await ctx.runQuery(
      internal.loans.getLoanNotificationContextInternal,
      args
    );
    if (!context) {
      return { ok: false, reason: "LOAN_CONTEXT_NOT_FOUND" };
    }

    const eventId = `loan-event:${args.loanId}:${args.eventType}:${Date.now()}`;
    const webhookUrl = process.env.N8N_REQUEST_WEBHOOK_URL;
    const secret = process.env.N8N_WEBHOOK_SECRET;

    if (!webhookUrl || !secret) {
      await ctx.runMutation(internal.loans.recordAutomationEventInternal, {
        idempotencyKey: `${eventId}:skipped`,
        loanId: args.loanId,
        eventType: "request_notification_sent",
        channel: "n8n_webhook",
        status: "skipped",
        summary: `Webhook skipped (configure N8N_REQUEST_WEBHOOK_URL and N8N_WEBHOOK_SECRET in Convex env)`,
      });
      return { ok: false, reason: "WEBHOOK_NOT_CONFIGURED" };
    }

    const payload = {
      eventId,
      ...context,
      emittedAt: new Date().toISOString(),
    };
    const rawBody = JSON.stringify(payload);
    const { timestamp, signature } = await signHmacPayload(secret, rawBody);

    const maxAttempts = 3;
    let lastError = "Unknown error";

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(webhookUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [HMAC_TIMESTAMP_HEADER]: String(timestamp),
            [HMAC_SIGNATURE_HEADER]: signature,
            [HMAC_EVENT_ID_HEADER]: eventId,
          },
          body: rawBody,
        });

        if (res.ok) {
          return { ok: true, eventId, attempt };
        }
        lastError = `HTTP ${res.status}`;
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Network error";
      }

      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 400));
      }
    }

    // Record failure so it is visible in the UI and never fails silently
    await ctx.runMutation(internal.loans.recordAutomationEventInternal, {
      idempotencyKey: `${eventId}:failed`,
      loanId: args.loanId,
      eventType: "workflow_error",
      channel: "n8n_webhook",
      status: "failed",
      summary: `Failed to trigger n8n notification (${args.eventType}) after ${maxAttempts} attempts: ${lastError}`,
    });

    return { ok: false, reason: lastError };
  },
});
