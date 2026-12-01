import { expect, test } from "@playwright/test";

const callId = "00000000-0000-4000-8000-000000006011";
const requestId = "00000000-0000-4000-8000-000000006099";
const me = {
  user_id: "00000000-0000-4000-8000-000000000001",
  memberships: [{ surgery_id: "clinic_001", role: "RECEPTIONIST" }],
};

test("fictional patient registry shows scoped identity and read-only historical data", async ({
  page,
}) => {
  await page.route("**/api/staff/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace("/api/staff/", "");
    await route.fulfill({
      json:
        path === "auth/me"
          ? me
          : path === "patients"
            ? {
                items: [
                  {
                    patient_id: "DEMO-P1001",
                    full_name: "Demo Sam Taylor",
                    date_of_birth: "1980-05-12",
                    surgery_id: "clinic_001",
                    synthetic_only: true,
                    medical_history: ["Demo condition Alpha (invented)"],
                    allergies: [],
                    appointments: [],
                    prescriptions: [
                      {
                        prescription_id: "DEMO-RX10011",
                        medication_label: "Demo Medicine Alpha (fictional)",
                        historical_directions: "Historical schedule A, not instructions",
                        recorded_on: "2026-01-15",
                      },
                    ],
                  },
                ],
                has_more: false,
              }
            : { calls: 0 },
    });
  });
  await page.goto("/staff");
  await page.getByRole("button", { name: "Fictional patients", exact: true }).click();
  await expect(page.getByText("Demo Sam Taylor · fictional demo patient")).toBeVisible();
  await expect(page.getByText("Patient ID: DEMO-P1001 · DOB: 1980-05-12")).toBeVisible();
  await page.getByText("View fictional history", { exact: true }).click();
  await expect(page.getByText("Demo Medicine Alpha (fictional)", { exact: false })).toBeVisible();
  await expect(page.getByText("History is not clinical advice", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Calls", exact: true }).click();
  await expect(page.getByText("Demo Sam Taylor · fictional demo patient")).toHaveCount(0);
});

test("staff signs in, reviews a request with CSRF, sees cited conversation history and signs out", async ({
  page,
}) => {
  let signedIn = false,
    reviewed = false;
  await page.route("**/api/staff/**", async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname.replace("/api/staff/", "");
    let status = 200,
      body: unknown = {};
    if (path === "auth/login") {
      signedIn = true;
      body = { csrf_token: "C".repeat(43) };
    } else if (path === "auth/me") {
      status = signedIn ? 200 : 401;
      body = signedIn ? me : {};
    } else if (path === "auth/logout") {
      signedIn = false;
      body = { logged_out: true };
    } else if (path === "console/overview") body = { calls: 1, submitted: reviewed ? 0 : 1 };
    else if (path === "calls")
      body = { items: [{ call_id: callId, status: "ENDED" }], has_more: false };
    else if (path === `calls/${callId}`)
      body = {
        call_id: callId,
        surgery_id: "clinic_001",
        revision: 3,
        generation_id: callId,
        status: "ENDED",
        escalation_locked: false,
        recovery_consent: false,
        requests: [],
        turns: [
          {
            turn_id: callId,
            sequence: 1,
            transcript: "opening hours",
            reply: { response_text: "Synthetic demo policy: weekday hours." },
          },
        ],
        dialogue_state: {
          last_reply: {
            response_text: "Synthetic demo policy: weekday hours.",
            evidence: [
              {
                chunk_id: "a",
                document_id: "maple-demo-handbook",
                version: "0.1.1",
                section_id: "hours",
              },
            ],
          },
        },
      };
    else if (path === `calls/${callId}/events`)
      body = {
        items: [
          {
            event_id: callId,
            sequence: 1,
            event_type: "DIALOGUE_SAVED",
            payload: { evidence: "synthetic" },
          },
        ],
        has_more: false,
      };
    else if (path === "intake-requests")
      body = {
        items: [
          {
            request_id: requestId,
            call_id: callId,
            intent: "APPOINTMENT",
            status: reviewed ? "REVIEWED" : "SUBMITTED",
            fields: { patient_name: "Demo Alex", callback_id: "DEMO-ABCD" },
          },
        ],
        has_more: false,
      };
    else if (path === `intake-requests/${requestId}`) {
      expect(route.request().headers()["x-csrf-token"]).toBe("C".repeat(43));
      expect(route.request().postDataJSON()).toMatchObject({
        reviewed: true,
        expected_revision: 3,
        generation_id: callId,
      });
      reviewed = true;
      body = { request_status: "REVIEWED" };
    } else if (path === "console/policies")
      body = {
        status: "ENABLED",
        items: [
          {
            surgery_id: "clinic_001",
            snapshot_id: "a".repeat(64),
            sections: [
              {
                chunk_id: "b".repeat(64),
                title: "Opening hours",
                document_id: "maple-demo-handbook",
                version: "0.1.1",
                text: "Synthetic weekday hours.",
              },
            ],
          },
        ],
      };
    else body = { items: [], has_more: false };
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto("/staff");
  await page.getByLabel("Email", { exact: true }).fill("maple-demo.reception@caregate.test");
  await page.getByLabel("Password", { exact: true }).fill("fictional-test-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Assigned practice")).toHaveValue("clinic_001");
  await expect(page.getByLabel("Assigned practice").locator("option")).toHaveCount(1);
  await page.getByRole("button", { name: "Requests", exact: true }).click();
  await page.getByRole("button", { name: "Mark reviewed", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("Marked reviewed");
  await expect(page.getByRole("button", { name: "Mark reviewed", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Open call", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Conversation transcript" })).toBeVisible();
  await expect(page.getByText("Source: maple-demo-handbook@0.1.1#hours")).toBeVisible();
  await page.getByRole("button", { name: "Policies", exact: true }).click();
  await expect(page.getByText("ENABLED", { exact: true })).toBeVisible();
  await expect(page.getByText("Opening hours · maple-demo-handbook @ 0.1.1")).toBeVisible();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByText("Demo Alex")).toHaveCount(0);
});

test("staff has retryable empty/error states and missing CSRF disables writes", async ({
  page,
}) => {
  let fail = true;
  await page.route("**/api/staff/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("auth/me"))
      return route.fulfill({ contentType: "application/json", body: JSON.stringify(me) });
    if (fail) return route.fulfill({ status: 503, body: "{}" });
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ items: [], has_more: false }),
    });
  });
  await page.goto("/staff");
  await expect(page.getByText("This tab has no CSRF proof.", { exact: false })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("unavailable");
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeDisabled();
  fail = false;
  await page.getByRole("button", { name: "Recovery inbox", exact: true }).click();
  await expect(page.getByText("No recovery inbox for this practice and page.")).toBeVisible();
});

test("staff proxy rejects worker credential routes and foreign write origins", async ({
  request,
}) => {
  expect(
    (await request.post("/api/staff/voice/worker/anything/claim", { data: {} })).status(),
  ).toBe(404);
  expect(
    (
      await request.post("/api/staff/auth/login", {
        headers: { Origin: "https://foreign.test" },
        data: {},
      })
    ).status(),
  ).toBe(403);
});
