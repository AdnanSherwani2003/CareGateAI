"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import practices from "../../../../knowledge-base/practices.json";

type Membership = { surgery_id: string; role: string };
type Me = { user_id: string; memberships: Membership[] };
type Row = Record<string, unknown>;
type Call = {
  call_id: string;
  surgery_id: string;
  revision: number;
  generation_id: string;
  status: string;
  escalation_locked: boolean;
  recovery_consent: boolean;
  turns: {
    turn_id: string;
    transcript: string;
    sequence: number;
    reply?: { response_text: string } | null;
  }[];
  requests: Row[];
  dialogue_state: {
    state: string;
    last_reply: { response_text: string; evidence?: Row[]; retrieval?: Row; trace?: Row };
  } | null;
};
type View =
  | "overview"
  | "calls"
  | "requests"
  | "safety"
  | "policies"
  | "recovery"
  | "evaluations"
  | "patients";
const labels: Record<View, string> = {
  overview: "Overview",
  calls: "Calls",
  requests: "Requests",
  safety: "Safety events",
  policies: "Policies",
  recovery: "Recovery inbox",
  evaluations: "Evaluations",
  patients: "Fictional patients",
};
const value = (row: Row, key: string) =>
  typeof row[key] === "string" || typeof row[key] === "number" ? String(row[key]) : "—";
const when = (text: unknown) => (typeof text === "string" ? new Date(text).toLocaleString() : "—");
class ApiError extends Error {
  constructor(public status: number) {
    super(
      status === 409
        ? "This record changed. Refresh before retrying."
        : status === 401
          ? "Your session expired. Sign in again."
          : status === 403
            ? "Access or CSRF verification rejected. Sign in again if needed."
            : "The staff service is unavailable. Please retry.",
    );
  }
}

export function StaffConsole() {
  const [me, setMe] = useState<Me | null>(null);
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [csrf, setCsrf] = useState("");
  const [surgery, setSurgery] = useState("");
  const [view, setView] = useState<View>("overview");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Row | null>(null);
  const [detail, setDetail] = useState<Call | null>(null);
  const [events, setEvents] = useState<Row[]>([]);
  const [eventPage, setEventPage] = useState(1);
  const [moreEvents, setMoreEvents] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const epoch = useRef(0);

  const api = useCallback(
    async (path: string, method = "GET", body?: unknown, key?: string) => {
      const response = await fetch(`/api/staff/${path}`, {
        method,
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          ...(method === "GET"
            ? {}
            : { "x-csrf-token": csrf, "idempotency-key": key ?? crypto.randomUUID() }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) throw new ApiError(response.status);
      return response.json() as Promise<Row>;
    },
    [csrf],
  );

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/staff/auth/me", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 401) return null;
        if (!r.ok) throw new ApiError(r.status);
        return r.json() as Promise<Me>;
      })
      .then((user) => {
        if (!cancelled) {
          setMe(user);
          setSurgery(user?.memberships[0]?.surgery_id ?? "");
          setCsrf(sessionStorage.getItem("caregate_staff_csrf") ?? "");
        }
      })
      .catch(() => {
        if (!cancelled) setMessage("Cannot reach the staff service. Reload to retry.");
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });
    return () => {
      cancelled = true;
      epoch.current++;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!me || !surgery) return;
    const ticket = ++epoch.current;
    setBusy(true);
    setMessage("");
    setData(null);
    setDetail(null);
    setEvents([]);
    const path =
      view === "calls"
        ? "calls"
        : view === "requests"
          ? "intake-requests"
          : view === "safety"
            ? "safety-events"
            : view === "patients"
              ? "patients"
              : `console/${view}`;
    try {
      const result = await api(
        `${path}?surgery_id=${encodeURIComponent(surgery)}${["overview", "policies"].includes(view) ? "" : `&page=${page}&limit=20`}`,
      );
      if (ticket === epoch.current) setData(result);
    } catch (error) {
      if (ticket === epoch.current) {
        setMessage(error instanceof Error ? error.message : "Request failed.");
        if (error instanceof ApiError && error.status === 401) setMe(null);
      }
    } finally {
      if (ticket === epoch.current) setBusy(false);
    }
  }, [api, me, surgery, view, page]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await api("auth/login", "POST", { email, password });
      const proof = String(response.csrf_token);
      sessionStorage.setItem("caregate_staff_csrf", proof);
      setCsrf(proof);
      setPassword("");
      const user = (await api("auth/me")) as unknown as Me;
      setMe(user);
      setSurgery(user.memberships[0]?.surgery_id ?? "");
      setView("overview");
      setPage(1);
    } catch (error) {
      setMessage(
        error instanceof ApiError && error.status === 401
          ? "Email or password not recognized."
          : error instanceof Error
            ? error.message
            : "Sign-in failed.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    setBusy(true);
    try {
      await api("auth/logout", "POST", {});
      epoch.current++;
      setMe(null);
      setData(null);
      setDetail(null);
      setEvents([]);
      setCsrf("");
      sessionStorage.removeItem("caregate_staff_csrf");
      setMessage("Signed out.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Sign-out failed.");
    } finally {
      setBusy(false);
    }
  }
  async function openCall(id: string, append = false, nextPage = 1) {
    const ticket = epoch.current;
    setBusy(true);
    setMessage("");
    try {
      const [call, audit] = await Promise.all([
        api(`calls/${id}`),
        api(`calls/${id}/events?page=${nextPage}&limit=20`),
      ]);
      if (ticket !== epoch.current) return;
      setDetail(call as unknown as Call);
      setEvents((previous) =>
        append ? [...previous, ...(audit.items as Row[])] : (audit.items as Row[]),
      );
      setEventPage(nextPage);
      setMoreEvents(audit.has_more === true);
    } catch (error) {
      if (ticket === epoch.current)
        setMessage(error instanceof Error ? error.message : "Could not load call.");
    } finally {
      if (ticket === epoch.current) setBusy(false);
    }
  }
  async function review(row: Row) {
    setBusy(true);
    setMessage("");
    try {
      const call = await api(`calls/${value(row, "call_id")}`);
      await api(`intake-requests/${value(row, "request_id")}`, "PATCH", {
        contract_version: "0.2.0",
        expected_revision: call.revision,
        generation_id: call.generation_id,
        reviewed: true,
      });
      await refresh();
      setMessage("Marked reviewed. No booking or external message was created.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Review failed.");
    } finally {
      setBusy(false);
    }
  }
  async function reply(row: Row, text: "YES" | "STOP" | "UNKNOWN") {
    setBusy(true);
    setMessage("");
    try {
      const call = await api(`calls/${value(row, "callId")}`);
      await api(`sms/${value(row, "id")}/reply`, "POST", {
        contract_version: "0.6.0",
        event_id: crypto.randomUUID(),
        expected_revision: call.revision,
        generation_id: call.generation_id,
        reply: text,
      });
      await refresh();
      setMessage(
        text === "YES"
          ? "Flagged for staff review. The conversation was not automatically resumed."
          : text === "STOP"
            ? "Opted out. Further simulated follow-ups are blocked."
            : "Unknown reply recorded; awaiting staff review.",
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Simulated reply failed.");
    } finally {
      setBusy(false);
    }
  }
  const button = "rounded-lg border border-slate-300 px-4 py-2 font-medium disabled:opacity-40";
  if (checking)
    return (
      <p role="status" className="mt-8">
        Checking staff session…
      </p>
    );
  if (!me)
    return (
      <section className="mt-8 max-w-lg rounded-2xl border bg-white p-7">
        <h2 className="text-xl font-semibold">Staff sign in</h2>
        <p className="mt-2 text-sm text-slate-600">
          Use a seeded fictional practice account. Sessions are limited to its assigned practices.
        </p>
        <form onSubmit={(event) => void login(event)} className="mt-5 space-y-4">
          <label className="block">
            Email
            <input
              required
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-lg border p-3"
            />
          </label>
          <label className="block">
            Password
            <input
              required
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded-lg border p-3"
            />
          </label>
          <button
            disabled={busy}
            className="rounded-lg bg-teal-800 px-5 py-3 font-semibold text-white disabled:opacity-40"
          >
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p role="status" className="mt-4 text-sm text-red-800">
          {message}
        </p>
      </section>
    );

  const rows = Array.isArray(data?.items) ? (data.items as Row[]) : [];
  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border bg-white p-5">
        <label className="font-medium">
          Assigned practice
          <select
            aria-label="Assigned practice"
            value={surgery}
            disabled={busy}
            onChange={(e) => {
              epoch.current++;
              setData(null);
              setDetail(null);
              setEvents([]);
              setSurgery(e.target.value);
              setPage(1);
            }}
            className="mt-2 block min-w-64 rounded-lg border p-3"
          >
            {me.memberships.map((m) => (
              <option key={m.surgery_id} value={m.surgery_id}>
                {practices.find((p) => p.surgery_id === m.surgery_id)?.name ?? m.surgery_id} ·{" "}
                {m.role}
              </option>
            ))}
          </select>
        </label>
        <button disabled={busy || !csrf} onClick={() => void logout()} className={button}>
          Sign out
        </button>
      </div>
      {!csrf && (
        <p className="mt-4 rounded-lg bg-amber-50 p-4">
          This tab has no CSRF proof.{" "}
          <button
            className="underline"
            onClick={() => {
              epoch.current++;
              setMe(null);
              setData(null);
              setDetail(null);
              setEvents([]);
            }}
          >
            Sign in again
          </button>{" "}
          to enable changes.
        </p>
      )}
      <nav aria-label="Staff sections" className="mt-6 flex flex-wrap gap-2">
        {(Object.keys(labels) as View[]).map((v) => (
          <button
            key={v}
            aria-current={view === v ? "page" : undefined}
            disabled={busy}
            onClick={() => {
              if (v === view) return;
              epoch.current++;
              setData(null);
              setDetail(null);
              setEvents([]);
              setView(v);
              setPage(1);
            }}
            className={`${button} ${view === v ? "border-teal-800 bg-teal-800 text-white" : "bg-white"}`}
          >
            {labels[v]}
          </button>
        ))}
      </nav>
      <div className="mt-5 flex items-center justify-between gap-4">
        <p role="status" className="text-sm text-slate-600">
          {busy ? "Loading…" : message || `${labels[view]} · fictional data only`}
        </p>
        <button className={button} disabled={busy} onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {data && view === "overview" && (
        <dl className="mt-5 grid gap-4 sm:grid-cols-4">
          {Object.entries(data)
            .filter(([key]) => key !== "synthetic_only")
            .map(([key, count]) => (
              <div key={key} className="rounded-xl border bg-white p-5">
                <dt className="capitalize text-slate-600">{key}</dt>
                <dd className="mt-2 text-3xl font-semibold">{String(count)}</dd>
              </div>
            ))}
        </dl>
      )}
      {data && view === "policies" && (
        <div className="mt-5 space-y-4">
          <p>
            Catalog: <strong>{String(data.status)}</strong>. Changes use the validated developer
            file workflow.
          </p>
          {rows.map((row) => (
            <article key={value(row, "surgery_id")} className="rounded-xl border bg-white p-5">
              <p className="break-all text-xs text-slate-500">
                Snapshot {value(row, "snapshot_id")}
              </p>
              {(row.sections as Row[]).map((section) => (
                <details key={value(section, "chunk_id")} className="mt-4">
                  <summary className="cursor-pointer font-medium">
                    {value(section, "title")} · {value(section, "document_id")} @{" "}
                    {value(section, "version")}
                  </summary>
                  <p className="mt-2 text-sm leading-6">{value(section, "text")}</p>
                </details>
              ))}
            </article>
          ))}
        </div>
      )}
      {data && !["overview", "policies"].includes(view) && (
        <div className="mt-5 space-y-3">
          {!rows.length && (
            <p className="rounded-xl border bg-white p-6">
              No {labels[view].toLowerCase()} for this practice and page.
            </p>
          )}
          {rows.map((row) => (
            <article
              key={String(
                row.call_id ?? row.request_id ?? row.event_id ?? row.patient_id ?? row.id,
              )}
              className="rounded-xl border bg-white p-5"
            >
              {view === "calls" && (
                <>
                  <p className="font-semibold">
                    {value(row, "status")} · {when(row.created_at)}
                  </p>
                  <p className="mt-1 break-all text-sm">Call {value(row, "call_id")}</p>
                  <button
                    className={`${button} mt-3`}
                    disabled={busy}
                    onClick={() => void openCall(value(row, "call_id"))}
                  >
                    Open call
                  </button>
                </>
              )}
              {view === "patients" && (
                <>
                  <p className="font-semibold">
                    {value(row, "full_name")} · fictional demo patient
                  </p>
                  <p className="mt-2 text-sm">
                    Patient ID: {value(row, "patient_id")} · DOB: {value(row, "date_of_birth")}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    Synthetic records only. History is not clinical advice or prescription approval.
                  </p>
                  <details className="mt-3 text-sm">
                    <summary className="cursor-pointer font-medium">View fictional history</summary>
                    <p className="mt-2">
                      Medical history:{" "}
                      {Array.isArray(row.medical_history) ? row.medical_history.join("; ") : "—"}
                    </p>
                    <p className="mt-2">
                      Recorded fictional allergies:{" "}
                      {Array.isArray(row.allergies) && row.allergies.length
                        ? row.allergies.join("; ")
                        : "No entries recorded"}
                    </p>
                    <p className="mt-3 font-medium">Historical fictional prescriptions</p>
                    {Array.isArray(row.prescriptions) &&
                      (row.prescriptions as Row[]).map((p) => (
                        <p className="mt-1" key={value(p, "prescription_id")}>
                          {value(p, "prescription_id")}: {value(p, "medication_label")} ·{" "}
                          {value(p, "recorded_on")} · {value(p, "historical_directions")}
                        </p>
                      ))}
                    <p className="mt-3 font-medium">Simulated appointments</p>
                    {Array.isArray(row.appointments) &&
                      (row.appointments as Row[]).map((a) => (
                        <p className="mt-1" key={value(a, "appointment_id")}>
                          {value(a, "appointment_id")}: {value(a, "date")} {value(a, "time")} UK
                          local time · {value(a, "kind")} · {value(a, "status")}
                        </p>
                      ))}
                  </details>
                </>
              )}
              {view === "requests" && (
                <>
                  <p className="font-semibold">
                    {value(row, "intent").replaceAll("_", " ")} · {value(row, "status")}
                  </p>
                  <p className="mt-2 text-sm">
                    {Object.entries(row.fields as Row)
                      .filter(([, v]) => v !== null)
                      .map(([k, v]) => `${k.replaceAll("_", " ")}: ${String(v)}`)
                      .join(" · ")}
                  </p>
                  <div className="mt-3 flex gap-2">
                    <button
                      disabled={busy}
                      className={button}
                      onClick={() => void openCall(value(row, "call_id"))}
                    >
                      Open call
                    </button>
                    {row.status === "SUBMITTED" && (
                      <button
                        disabled={busy || !csrf}
                        className={button}
                        onClick={() => void review(row)}
                      >
                        Mark reviewed
                      </button>
                    )}
                  </div>
                </>
              )}
              {view === "safety" && (
                <>
                  <p className="font-semibold">Synthetic safety stop · {when(row.created_at)}</p>
                  <p className="mt-2 text-sm">
                    Engineering event; no clinical assessment is implied.
                  </p>
                  <button
                    className={`${button} mt-3`}
                    disabled={busy}
                    onClick={() => void openCall(value(row, "call_id"))}
                  >
                    Open call
                  </button>
                </>
              )}
              {view === "recovery" && (
                <>
                  <p className="font-semibold">
                    {value(row, "status").replaceAll("_", " ")} · {value(row, "callbackId")}
                  </p>
                  <p className="mt-2">{value(row, "message")}</p>
                  <p className="mt-2 text-xs text-slate-500">
                    {value(row, "templateVersion")} · {when(row.createdAt)} · no external delivery
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      disabled={busy}
                      className={button}
                      onClick={() => void openCall(value(row, "callId"))}
                    >
                      Open call
                    </button>
                    {(["YES", "STOP", "UNKNOWN"] as const).map((text) => (
                      <button
                        key={text}
                        disabled={busy || !csrf || row.status === "OPTED_OUT"}
                        className={button}
                        onClick={() => void reply(row, text)}
                      >
                        Simulate {text}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {view === "evaluations" && (
                <>
                  <p className="font-semibold">
                    {value(row, "passed")} / {value(row, "samples")} passed
                  </p>
                  <p className="mt-2 text-sm">
                    {value(row, "fixtureVersion")} · {value(row, "runnerVersion")} ·{" "}
                    {when(row.createdAt)}
                  </p>
                  <p className="mt-2 break-all text-xs text-slate-500">
                    {value(row, "modelId")} · Developer regression evidence; not clinical
                    validation.
                  </p>
                </>
              )}
            </article>
          ))}
          <div className="flex items-center gap-3">
            <button
              className={button}
              disabled={busy || page === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous page
            </button>
            <span>Page {page}</span>
            <button
              className={button}
              disabled={busy || data.has_more !== true}
              onClick={() => setPage((p) => p + 1)}
            >
              Next page
            </button>
          </div>
        </div>
      )}
      {detail && (
        <section
          aria-labelledby="call-detail-heading"
          className="mt-8 rounded-2xl border border-teal-200 bg-white p-6"
        >
          <h2 id="call-detail-heading" className="text-xl font-semibold">
            Call detail · {detail.status}
          </h2>
          <p className="mt-2 break-all text-xs text-slate-500">
            {detail.call_id} · revision {detail.revision} · safety lock{" "}
            {String(detail.escalation_locked)} · recovery consent {String(detail.recovery_consent)}
          </p>
          <h3 className="mt-5 font-semibold">Conversation transcript</h3>
          <ol className="mt-3 space-y-2">
            {detail.turns.map((turn) => (
              <li key={turn.turn_id} className="rounded-lg bg-slate-50 p-3">
                <strong className="text-xs text-teal-800">Caller (normalized)</strong>
                <p>
                  {turn.sequence}. {turn.transcript}
                </p>
                {turn.reply && (
                  <>
                    <strong className="mt-3 block text-xs text-teal-800">CareGate</strong>
                    <p>{turn.reply.response_text}</p>
                  </>
                )}
              </li>
            ))}
          </ol>
          {detail.dialogue_state && (
            <>
              <h3 className="mt-5 font-semibold">Last validated reply</h3>
              <p className="mt-2">{detail.dialogue_state.last_reply.response_text}</p>
              {detail.dialogue_state.last_reply.evidence?.map((e) => (
                <p key={value(e, "chunk_id")} className="mt-2 break-all text-xs text-teal-800">
                  Source: {value(e, "document_id")}@{value(e, "version")}#{value(e, "section_id")}
                </p>
              ))}
              <details className="mt-4">
                <summary className="cursor-pointer font-medium">
                  Retrieval and validation trace
                </summary>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-slate-50 p-3 text-xs">
                  {JSON.stringify(
                    {
                      retrieval: detail.dialogue_state.last_reply.retrieval,
                      validation: detail.dialogue_state.last_reply.trace,
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            </>
          )}
          <h3 className="mt-5 font-semibold">Ordered audit</h3>
          <ol className="mt-3 space-y-2">
            {events.map((event) => (
              <li key={value(event, "event_id")}>
                <details className="rounded-lg bg-slate-50 p-3">
                  <summary className="cursor-pointer">
                    {value(event, "sequence")}. {value(event, "event_type")} ·{" "}
                    {when(event.created_at)}
                  </summary>
                  <pre className="mt-2 overflow-x-auto text-xs">
                    {JSON.stringify(event.payload, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ol>
          {moreEvents && (
            <button
              className={`${button} mt-4`}
              disabled={busy}
              onClick={() => void openCall(detail.call_id, true, eventPage + 1)}
            >
              Load more audit
            </button>
          )}
        </section>
      )}
    </section>
  );
}
