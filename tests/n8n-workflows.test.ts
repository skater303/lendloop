import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const WORKFLOWS_DIR = path.resolve(__dirname, "../n8n/workflows");

const SECRET_PATTERNS = [
  /sk_live_[A-Za-z0-9]+/,
  /sk_test_[A-Za-z0-9]{16,}/,
  /pk_live_[A-Za-z0-9]+/,
  /ghp_[A-Za-z0-9]{20,}/,
  /xox[baprs]-[A-Za-z0-9-]{10,}/,
  /Bearer\s+[A-Za-z0-9._-]{20,}/i,
  /-----BEGIN (RSA |EC )?PRIVATE KEY-----/,
];

describe("Exported n8n workflows integrity & secret hygiene", () => {
  const expectedFiles = [
    "01-request-notification.json",
    "02-overdue-reminders.json",
    "03-error-handler.json",
  ];

  it("includes all three required n8n workflow JSON files", () => {
    for (const file of expectedFiles) {
      expect(fs.existsSync(path.join(WORKFLOWS_DIR, file))).toBe(true);
    }
  });

  for (const file of expectedFiles) {
    it(`validates JSON structure and zero hardcoded secrets in ${file}`, () => {
      const raw = fs.readFileSync(path.join(WORKFLOWS_DIR, file), "utf-8");
      const parsed = JSON.parse(raw) as {
        name?: string;
        nodes?: Array<{
          name: string;
          type: string;
          typeVersion?: number;
          retryOnFail?: boolean;
          parameters?: Record<string, unknown>;
        }>;
        connections?: Record<string, unknown>;
        settings?: Record<string, unknown>;
      };

      expect(parsed.name).toBeTruthy();
      expect(Array.isArray(parsed.nodes)).toBe(true);
      expect((parsed.nodes ?? []).length).toBeGreaterThanOrEqual(2);
      expect(parsed.connections).toBeTypeOf("object");

      for (const pattern of SECRET_PATTERNS) {
        expect(raw).not.toMatch(pattern);
      }

      // Verify n8n IF v2 nodes use the v2 conditions.conditions array schema (not legacy v1 boolean array)
      const ifNodes = (parsed.nodes ?? []).filter(
        (node) => node.type === "n8n-nodes-base.if" && node.typeVersion === 2
      );
      for (const ifNode of ifNodes) {
        const condObj = ifNode.parameters?.conditions as
          | { conditions?: unknown[]; boolean?: unknown }
          | undefined;
        expect(Array.isArray(condObj?.conditions)).toBe(true);
        expect(condObj?.boolean).toBeUndefined();
      }

      if (file !== "03-error-handler.json") {
        // Operational workflows must reference env vars for HMAC and configure an error workflow
        expect(raw).toContain("LENDLOOP_HMAC_SECRET");
        expect(parsed.settings?.errorWorkflow).toBeTruthy();

        const httpNodes = (parsed.nodes ?? []).filter(
          (node) => node.type === "n8n-nodes-base.httpRequest"
        );
        expect(httpNodes.length).toBeGreaterThanOrEqual(2);
        for (const httpNode of httpNodes) {
          expect(httpNode.retryOnFail).toBe(true);
        }
      }
    });
  }
});
