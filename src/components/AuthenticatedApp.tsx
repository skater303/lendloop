"use client";

import { useEffect, useState } from "react";
import { UserButton } from "@clerk/nextjs";
import { useMutation, useQuery } from "convex/react";
import {
  AlertTriangle,
  BadgeCheck,
  Bell,
  Calendar,
  CheckCircle2,
  Pencil,
  Plus,
  RotateCcw,
  Shield,
  Trash2,
  Wrench,
  XCircle,
} from "lucide-react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { ToolCategory, ToolCondition } from "@convex/lib/domain";
import {
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  addDaysIso,
  categoryLabel,
  conditionLabel,
  formatRelativeTime,
  todayIsoDate,
} from "@/lib/constants";

type TabKey = "all" | "my_listings" | "my_requests" | "incoming" | "admin";

interface ToolFormState {
  toolId?: Id<"tools">;
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
}

const EMPTY_TOOL_FORM: ToolFormState = {
  name: "",
  category: "power_tools",
  condition: "good",
  description: "",
};

function StatusBadge({
  status,
  isOverdue,
}: {
  status: string;
  isOverdue?: boolean;
}) {
  if (isOverdue) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-800">
        <AlertTriangle className="h-3 w-3" />
        Overdue
      </span>
    );
  }

  const styles: Record<string, string> = {
    available: "bg-emerald-100 text-emerald-800",
    on_loan: "bg-amber-100 text-amber-800",
    pending: "bg-sky-100 text-sky-800",
    approved: "bg-emerald-100 text-emerald-800",
    declined: "bg-stone-200 text-stone-700",
    returned: "bg-stone-100 text-stone-600",
  };
  const labels: Record<string, string> = {
    available: "Available",
    on_loan: "On loan",
    pending: "Pending",
    approved: "Approved",
    declined: "Declined",
    returned: "Returned",
  };

  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
        styles[status] ?? "bg-stone-100 text-stone-700"
      }`}
    >
      {labels[status] ?? status}
    </span>
  );
}

export function AuthenticatedApp() {
  const ensureCurrentUser = useMutation(api.users.ensureCurrentUser);
  const [synced, setSynced] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>("all");
  const [categoryFilter, setCategoryFilter] = useState<ToolCategory | "all">("all");
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // Tool create/edit modal state
  const [showToolModal, setShowToolModal] = useState(false);
  const [toolForm, setToolForm] = useState<ToolFormState>(EMPTY_TOOL_FORM);
  const [submittingTool, setSubmittingTool] = useState(false);

  // Borrow request modal state
  const [borrowTarget, setBorrowTarget] = useState<{
    _id: Id<"tools">;
    name: string;
  } | null>(null);
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [endDate, setEndDate] = useState(addDaysIso(todayIsoDate(), 3));
  const [borrowNotes, setBorrowNotes] = useState("");
  const [submittingBorrow, setSubmittingBorrow] = useState(false);

  useEffect(() => {
    let active = true;
    ensureCurrentUser({})
      .then(() => {
        if (active) setSynced(true);
      })
      .catch((err) => {
        if (active) {
          setErrorBanner(err instanceof Error ? err.message : "Failed to sync profile.");
        }
      });
    return () => {
      active = false;
    };
  }, [ensureCurrentUser]);

  const me = useQuery(api.users.me, synced ? {} : "skip");
  const allTools = useQuery(
    api.tools.listAllForMembers,
    synced && me
      ? { category: categoryFilter === "all" ? undefined : categoryFilter }
      : "skip"
  );
  const myTools = useQuery(api.tools.listMyTools, synced && me ? {} : "skip");
  const myRequests = useQuery(api.loans.myRequests, synced && me ? {} : "skip");
  const incomingRequests = useQuery(
    api.loans.incomingRequests,
    synced && me ? {} : "skip"
  );

  const isAdmin = me?.role === "admin";
  const adminLoans = useQuery(
    api.loans.listAllLoansAdmin,
    synced && isAdmin && activeTab === "admin" ? {} : "skip"
  );
  const adminUsers = useQuery(
    api.users.listUsersAdmin,
    synced && isAdmin && activeTab === "admin" ? {} : "skip"
  );

  const createTool = useMutation(api.tools.createTool);
  const updateTool = useMutation(api.tools.updateTool);
  const deleteTool = useMutation(api.tools.deleteTool);
  const adminRemoveTool = useMutation(api.tools.adminRemoveTool);
  const requestBorrow = useMutation(api.loans.requestBorrow);
  const respondToRequest = useMutation(api.loans.respondToRequest);
  const markReturned = useMutation(api.loans.markReturned);
  const setTrustedLender = useMutation(api.users.setTrustedLender);

  function showNotice(msg: string) {
    setErrorBanner(null);
    setSuccessBanner(msg);
    setTimeout(() => setSuccessBanner(null), 4000);
  }

  function showError(err: unknown) {
    setSuccessBanner(null);
    setErrorBanner(err instanceof Error ? err.message : "Something went wrong.");
  }

  async function handleSaveTool(e: React.FormEvent) {
    e.preventDefault();
    setSubmittingTool(true);
    try {
      if (toolForm.toolId) {
        await updateTool({
          toolId: toolForm.toolId,
          name: toolForm.name,
          category: toolForm.category,
          condition: toolForm.condition,
          description: toolForm.description,
        });
        showNotice("Listing updated.");
      } else {
        await createTool({
          name: toolForm.name,
          category: toolForm.category,
          condition: toolForm.condition,
          description: toolForm.description,
        });
        showNotice("Tool listed on LendLoop.");
      }
      setShowToolModal(false);
      setToolForm(EMPTY_TOOL_FORM);
    } catch (err) {
      showError(err);
    } finally {
      setSubmittingTool(false);
    }
  }

  async function handleBorrowSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!borrowTarget) return;
    setSubmittingBorrow(true);
    try {
      await requestBorrow({
        toolId: borrowTarget._id,
        startDate,
        endDate,
        notes: borrowNotes || undefined,
      });
      setBorrowTarget(null);
      setBorrowNotes("");
      setActiveTab("my_requests");
      showNotice("Borrow request submitted. Lender notification queued via n8n.");
    } catch (err) {
      showError(err);
    } finally {
      setSubmittingBorrow(false);
    }
  }

  const pendingIncomingCount =
    incomingRequests?.filter((r) => r.status === "pending").length ?? 0;

  return (
    <div className="min-h-screen bg-[#f8f7f4] text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-800 text-white">
              <Wrench className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-semibold tracking-tight">
                  LendLoop
                </span>
                {isAdmin && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-stone-900 px-2 py-0.5 text-[11px] font-medium text-white">
                    <Shield className="h-3 w-3" />
                    Admin
                  </span>
                )}
                {me?.trustedLender && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-900">
                    <BadgeCheck className="h-3 w-3" />
                    Trusted Lender
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500">
                Borrow what you need. Lend what you don&apos;t.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setToolForm(EMPTY_TOOL_FORM);
                setShowToolModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-emerald-900"
            >
              <Plus className="h-4 w-4" />
              List a tool
            </button>
            <UserButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {errorBanner && (
          <div className="mb-5 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-xs font-medium underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {successBanner && (
          <div className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {successBanner}
          </div>
        )}

        <nav className="mb-6 flex flex-wrap gap-2 border-b border-stone-200 pb-3">
          {(
            [
              { key: "all", label: "All Tools" },
              { key: "my_listings", label: `My Listings (${myTools?.length ?? 0})` },
              { key: "my_requests", label: `My Requests (${myRequests?.length ?? 0})` },
              {
                key: "incoming",
                label: `Incoming Requests${pendingIncomingCount > 0 ? ` (${pendingIncomingCount} pending)` : ""}`,
              },
              ...(isAdmin ? [{ key: "admin" as const, label: "Admin" }] : []),
            ] as Array<{ key: TabKey; label: string }>
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                activeTab === tab.key
                  ? "bg-stone-900 text-white"
                  : "bg-white text-stone-700 hover:bg-stone-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* ALL TOOLS TAB */}
        {activeTab === "all" && (
          <section>
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setCategoryFilter("all")}
                className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                  categoryFilter === "all"
                    ? "bg-emerald-800 text-white"
                    : "border border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
                }`}
              >
                All Categories
              </button>
              {TOOL_CATEGORIES.map((cat) => (
                <button
                  key={cat.value}
                  type="button"
                  onClick={() => setCategoryFilter(cat.value)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                    categoryFilter === cat.value
                      ? "bg-emerald-800 text-white"
                      : "border border-stone-200 bg-white text-stone-700 hover:bg-stone-50"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {allTools === undefined ? (
              <p className="text-sm text-stone-500">Loading neighborhood tools…</p>
            ) : allTools.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-10 text-center">
                <p className="text-sm font-medium text-stone-700">
                  No tools match this category yet.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {allTools.map((tool) => (
                  <article
                    key={tool._id}
                    className="flex flex-col justify-between rounded-xl border border-stone-200 bg-white p-5 shadow-xs"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-base font-semibold text-stone-900">
                          {tool.name}
                        </h3>
                        <StatusBadge status={tool.status} />
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-stone-600">
                        <span className="rounded bg-stone-100 px-2 py-0.5 font-medium">
                          {categoryLabel(tool.category)}
                        </span>
                        <span className="rounded bg-stone-100 px-2 py-0.5">
                          {conditionLabel(tool.condition)}
                        </span>
                      </div>
                      <p className="mt-3 text-sm leading-relaxed text-stone-600">
                        {tool.description}
                      </p>
                    </div>

                    <div className="mt-5 border-t border-stone-100 pt-3.5">
                      <div className="mb-3 flex items-center justify-between text-xs text-stone-500">
                        <span className="flex items-center gap-1">
                          Listed by{" "}
                          <strong className="font-medium text-stone-700">
                            {tool.ownerName}
                          </strong>
                          {tool.ownerTrustedLender && (
                            <span
                              title="Trusted Lender"
                              className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-800"
                            >
                              <BadgeCheck className="h-3 w-3" />
                              Trusted
                            </span>
                          )}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        {!tool.isOwnTool ? (
                          <button
                            type="button"
                            onClick={() =>
                              setBorrowTarget({ _id: tool._id, name: tool.name })
                            }
                            className="w-full rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white transition hover:bg-stone-800"
                          >
                            Request to borrow
                          </button>
                        ) : (
                          <span className="text-xs text-stone-400">Your listing</span>
                        )}

                        {isAdmin && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await adminRemoveTool({ toolId: tool._id });
                                showNotice(`Admin removed "${tool.name}".`);
                              } catch (err) {
                                showError(err);
                              }
                            }}
                            title="Admin remove listing"
                            className="rounded-lg border border-red-200 p-2 text-red-700 hover:bg-red-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>
        )}

        {/* MY LISTINGS TAB */}
        {activeTab === "my_listings" && (
          <section className="space-y-3">
            {myTools === undefined ? (
              <p className="text-sm text-stone-500">Loading your listings…</p>
            ) : myTools.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-10 text-center">
                <p className="text-sm font-medium text-stone-700">
                  You haven&apos;t listed any tools yet.
                </p>
              </div>
            ) : (
              myTools.map((tool) => (
                <div
                  key={tool._id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-stone-200 bg-white p-5"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-semibold">{tool.name}</h3>
                      <StatusBadge status={tool.status} />
                    </div>
                    <p className="mt-1 text-xs text-stone-500">
                      {categoryLabel(tool.category)} · {conditionLabel(tool.condition)}
                    </p>
                    <p className="mt-2 text-sm text-stone-600">{tool.description}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setToolForm({
                          toolId: tool._id,
                          name: tool.name,
                          category: tool.category,
                          condition: tool.condition,
                          description: tool.description,
                        });
                        setShowToolModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await deleteTool({ toolId: tool._id });
                          showNotice(`Removed "${tool.name}".`);
                        } catch (err) {
                          showError(err);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  </div>
                </div>
              ))
            )}
          </section>
        )}

        {/* MY REQUESTS TAB */}
        {activeTab === "my_requests" && (
          <section className="space-y-3">
            {myRequests === undefined ? (
              <p className="text-sm text-stone-500">Loading your borrow requests…</p>
            ) : myRequests.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-600">
                No borrow requests yet. Browse All Tools to request one.
              </div>
            ) : (
              myRequests.map((loan) => (
                <div
                  key={loan._id}
                  className="rounded-xl border border-stone-200 bg-white p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-semibold">{loan.toolName}</h3>
                        <StatusBadge status={loan.status} isOverdue={loan.isOverdue} />
                      </div>
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-stone-500">
                        <Calendar className="h-3.5 w-3.5" />
                        {loan.startDate} to {loan.endDate} · Lender: {loan.ownerName}
                      </p>
                    </div>
                  </div>

                  {loan.recentAutomation.length > 0 && (
                    <div className="mt-3 border-t border-stone-100 pt-2.5">
                      <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-stone-400">
                        Recent Automation Activity
                      </p>
                      <ul className="space-y-1">
                        {loan.recentAutomation.map((ev) => (
                          <li
                            key={ev._id}
                            className="flex items-center gap-1.5 text-xs text-stone-600"
                          >
                            <Bell className="h-3 w-3 text-emerald-700" />
                            <span>{ev.summary}</span>
                            <span className="text-stone-400">
                              · {formatRelativeTime(ev.createdAt)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))
            )}
          </section>
        )}

        {/* INCOMING REQUESTS TAB */}
        {activeTab === "incoming" && (
          <section className="space-y-3">
            {incomingRequests === undefined ? (
              <p className="text-sm text-stone-500">Loading incoming requests…</p>
            ) : incomingRequests.length === 0 ? (
              <div className="rounded-xl border border-stone-200 bg-white p-10 text-center text-sm text-stone-600">
                No incoming requests on your tools yet.
              </div>
            ) : (
              incomingRequests.map((loan) => (
                <div
                  key={loan._id}
                  className="rounded-xl border border-stone-200 bg-white p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-semibold">{loan.toolName}</h3>
                        <StatusBadge status={loan.status} isOverdue={loan.isOverdue} />
                      </div>
                      <p className="mt-1 text-xs text-stone-500">
                        Borrower: <strong>{loan.borrowerName}</strong> ·{" "}
                        {loan.startDate} to {loan.endDate}
                      </p>
                      {loan.notes && (
                        <p className="mt-2 text-sm text-stone-600">
                          &ldquo;{loan.notes}&rdquo;
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {loan.status === "pending" && (
                        <>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await respondToRequest({
                                  loanId: loan._id,
                                  decision: "approved",
                                });
                                showNotice("Request approved.");
                              } catch (err) {
                                showError(err);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await respondToRequest({
                                  loanId: loan._id,
                                  decision: "declined",
                                });
                                showNotice("Request declined.");
                              } catch (err) {
                                showError(err);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Decline
                          </button>
                        </>
                      )}

                      {loan.status === "approved" && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await markReturned({ loanId: loan._id });
                              showNotice("Loan marked as returned.");
                            } catch (err) {
                              showError(err);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-stone-800"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Mark returned
                        </button>
                      )}
                    </div>
                  </div>

                  {loan.recentAutomation.length > 0 && (
                    <div className="mt-3 border-t border-stone-100 pt-2.5">
                      <ul className="space-y-1">
                        {loan.recentAutomation.map((ev) => (
                          <li
                            key={ev._id}
                            className="flex items-center gap-1.5 text-xs text-stone-600"
                          >
                            <Bell className="h-3 w-3 text-emerald-700" />
                            <span>{ev.summary}</span>
                            <span className="text-stone-400">
                              · {formatRelativeTime(ev.createdAt)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ))
            )}
          </section>
        )}

        {/* ADMIN TAB (strictly enforced in Convex as well) */}
        {activeTab === "admin" && isAdmin && (
          <section className="space-y-8">
            <div className="rounded-xl border border-stone-200 bg-white p-6">
              <h2 className="text-base font-semibold text-stone-900">
                Trusted Lender Badges
              </h2>
              <p className="mt-1 text-xs text-stone-500">
                Server-enforced admin control (audit logged in Convex).
              </p>
              <div className="mt-4 divide-y divide-stone-100">
                {adminUsers?.map((u) => (
                  <div
                    key={u._id}
                    className="flex items-center justify-between py-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-stone-900">
                        {u.name}{" "}
                        <span className="text-xs text-stone-400">({u.role})</span>
                      </p>
                      <p className="text-xs text-stone-500">{u.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await setTrustedLender({
                            targetUserId: u._id,
                            trusted: !u.trustedLender,
                          });
                          showNotice(
                            `${u.name} ${!u.trustedLender ? "marked" : "unmarked"} as Trusted Lender.`
                          );
                        } catch (err) {
                          showError(err);
                        }
                      }}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        u.trustedLender
                          ? "bg-emerald-100 text-emerald-900 hover:bg-emerald-200"
                          : "border border-stone-200 text-stone-700 hover:bg-stone-50"
                      }`}
                    >
                      {u.trustedLender ? "Revoke Trusted" : "Mark Trusted Lender"}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-stone-200 bg-white p-6">
              <h2 className="text-base font-semibold text-stone-900">
                All Platform Loans ({adminLoans?.length ?? 0})
              </h2>
              <div className="mt-4 divide-y divide-stone-100">
                {adminLoans?.map((loan) => (
                  <div
                    key={loan._id}
                    className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm"
                  >
                    <div>
                      <span className="font-medium">{loan.toolName}</span>{" "}
                      <span className="text-xs text-stone-500">
                        ({loan.ownerName} → {loan.borrowerName})
                      </span>
                      <p className="text-xs text-stone-500">
                        {loan.startDate} to {loan.endDate} · Reminders sent:{" "}
                        {loan.reminderCount}
                      </p>
                    </div>
                    <StatusBadge status={loan.status} isOverdue={loan.isOverdue} />
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>

      {/* CREATE / EDIT TOOL MODAL */}
      {showToolModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold">
              {toolForm.toolId ? "Edit tool listing" : "List a tool"}
            </h2>
            <form onSubmit={handleSaveTool} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-stone-700">
                  Tool name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={80}
                  value={toolForm.name}
                  onChange={(e) =>
                    setToolForm({ ...toolForm, name: e.target.value })
                  }
                  placeholder="e.g. Cordless Hammer Drill"
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700">
                    Category
                  </label>
                  <select
                    value={toolForm.category}
                    onChange={(e) =>
                      setToolForm({
                        ...toolForm,
                        category: e.target.value as ToolCategory,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  >
                    {TOOL_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700">
                    Condition
                  </label>
                  <select
                    value={toolForm.condition}
                    onChange={(e) =>
                      setToolForm({
                        ...toolForm,
                        condition: e.target.value as ToolCondition,
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  >
                    {TOOL_CONDITIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700">
                  Short description
                </label>
                <textarea
                  required
                  minLength={5}
                  maxLength={400}
                  rows={3}
                  value={toolForm.description}
                  onChange={(e) =>
                    setToolForm({ ...toolForm, description: e.target.value })
                  }
                  placeholder="Include accessories, battery notes, or pickup tips."
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowToolModal(false)}
                  className="rounded-lg border border-stone-200 px-4 py-2 text-sm text-stone-700 hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingTool}
                  className="rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {submittingTool ? "Saving…" : "Save listing"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* REQUEST BORROW MODAL */}
      {borrowTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold">
              Request &ldquo;{borrowTarget.name}&rdquo;
            </h2>
            <form onSubmit={handleBorrowSubmit} className="mt-4 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700">
                    Start date
                  </label>
                  <input
                    type="date"
                    required
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700">
                    Return date
                  </label>
                  <input
                    type="date"
                    required
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700">
                  Optional note to lender
                </label>
                <textarea
                  rows={2}
                  maxLength={240}
                  value={borrowNotes}
                  onChange={(e) => setBorrowNotes(e.target.value)}
                  placeholder="e.g. Need it for Saturday shelf mounting, will return Sunday afternoon."
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBorrowTarget(null)}
                  className="rounded-lg border border-stone-200 px-4 py-2 text-sm text-stone-700 hover:bg-stone-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingBorrow}
                  className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
                >
                  {submittingBorrow ? "Sending…" : "Send request"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
