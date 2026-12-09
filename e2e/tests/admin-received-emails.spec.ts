/**
 * Admin received-email inbox — the mirror of the org mailbox (seeded into the
 * bundled imap-mock service and ingested by the backend's IMAP poller), the
 * dashboard's unread-email banner, and the reply flow.
 *
 * Self-contained: seeds two messages into the mock mailbox in beforeAll —
 * one fully specified and one deliberately subject-less (the mock omits the
 * Subject header, exercising the "(no subject)" display path end to end) —
 * and waits for ingestion via the API before any UI assertion — waiting for
 * the background poller is setup synchronization, not the verification
 * itself. afterAll resets the mock's mailbox and marks the ingested rows
 * read (via the API — the inbox banner counts every unread row, so leaving
 * ours unread would pollute the dashboard assertions of every other admin
 * spec). The SentEmail rows the reply creates are a natural by-product of
 * the flow and stay (the log is append-only).
 */
import { test, expect } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import { loginAsAdmin } from "../helpers/auth";
import { loginViaApi } from "../helpers/api";
import { imapMockGate, resetImapMessages, seedImapMessages } from "../helpers/imap-mock";

const suffix = Math.random().toString(36).slice(2, 8);
const TAG = "admin-received-emails";
const SUBJECT = `E2E inbox ${suffix}`;
const SENDER = `inbox-e2e-${suffix}@example.com`;
const FROM_NAME = `Inbox E2E ${suffix}`;
const REPLY_MESSAGE = `Replying from the e2e inbox spec ${suffix}.`;
// The subject-less companion message (no Subject header — see the spec docstring).
const SENDERLESS = `inbox-e2e-nosubj-${suffix}@example.com`;
const SUBJECTLESS_BODY = `The e2e no-subject body ${suffix}.`;

let gateReason: string | null = null;

/** The ingested row for one of this spec's seeded senders (id + payload). */
async function fetchIngested(api: APIRequestContext, sender: string) {
  const resp = await api.get(`/api/admin/emails/received?search=${encodeURIComponent(sender)}`);
  const body = (await resp.json()) as { emails: { id: number; from_email: string }[] };
  return body.emails.find((e) => e.from_email === sender) ?? null;
}

test.describe.serial("Admin received emails", () => {
  test.beforeAll(async ({ request: req }) => {
    gateReason = await imapMockGate();
    if (gateReason) return;

    await seedImapMessages(TAG, [
      {
        from_email: SENDER,
        from_name: FROM_NAME,
        subject: SUBJECT,
        text: `The e2e inbox body ${suffix}.`,
        // Distinct from `text` so the view dialog can prove the HTML part is stored but never rendered.
        html: `<p>The e2e inbox html-only part ${suffix}.</p>`,
      },
      {
        // No subject: the mock sends no Subject header, so the row exercises
        // the inbox UI's "(no subject)" fallback end to end.
        from_email: SENDERLESS,
        text: SUBJECTLESS_BODY,
      },
    ]);

    // The backend polls the mailbox in the background (RECEIVED_EMAIL_POLL_SECONDS);
    // wait for both seeded messages to land in the mirror before driving the UI.
    const api = await loginViaApi(req);
    await expect
      .poll(
        async () => (await fetchIngested(api, SENDER)) !== null && (await fetchIngested(api, SENDERLESS)) !== null,
        { timeout: 60_000, intervals: [2000] }
      )
      .toBe(true);
  });

  test.afterAll(async ({ request: req }) => {
    if (gateReason) return;
    await resetImapMessages(TAG);
    // Keep the shared dashboard banner clean: mark this spec's rows read.
    const api = await loginViaApi(req);
    for (const sender of [SENDER, SENDERLESS]) {
      const row = await fetchIngested(api, sender);
      if (row) await api.post(`/api/admin/emails/received/${row.id}/read`);
    }
  });

  test.beforeEach(() => {
    test.skip(gateReason !== null, gateReason ?? "");
  });

  test("the dashboard banner counts the unread email and deep-links to the inbox", async ({ page }) => {
    await loginAsAdmin(page);

    const banner = page.getByRole("link", { name: /new emails?/ });
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("href", /\/admin\/emails\?tab=received/);

    await banner.click();
    await expect(page).toHaveURL(/\/admin\/emails\?tab=received/);
  });

  test("the inbox lists the sender name and unread marker; opening marks it read", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin/emails?tab=received");

    await page.getByLabel("Sender or subject").fill(SUBJECT);
    const row = page.getByRole("row").filter({ hasText: SUBJECT });
    await expect(row).toBeVisible();
    // The From cell shows the display name next to the address — the list
    // payload must carry from_name even though no column toggle controls it.
    await expect(row).toContainText(FROM_NAME);
    await expect(row).toContainText(SENDER);
    await expect(row.getByRole("img", { name: "Unread" })).toBeAttached();

    // Opening the email marks it read (the list refreshes under the dialog).
    await row.getByRole("button", { name: "View" }).click();
    const dialog = page.getByRole("dialog", { name: `Email from ${SENDER}` });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(`The e2e inbox body ${suffix}.`);
    // The HTML part is stored for fidelity but never rendered.
    await expect(dialog).not.toContainText("html-only part");

    // Read-state filter flips: the row leaves "unread" and joins "read".
    await page.getByLabel("Close").click();
    await page.getByLabel("Read state filter").selectOption("read");
    await expect(page.getByRole("row").filter({ hasText: SUBJECT })).toBeVisible();
    await page.getByLabel("Read state filter").selectOption("unread");
    await expect(page.getByRole("row").filter({ hasText: SUBJECT })).toHaveCount(0);
  });

  test("replying threads the original subject and logs the send", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin/emails?tab=received");
    await page.getByLabel("Sender or subject").fill(SUBJECT);
    await page.getByRole("row").filter({ hasText: SUBJECT }).getByRole("button", { name: "View" }).click();

    const dialog = page.getByRole("dialog", { name: `Email from ${SENDER}` });
    await dialog.getByRole("button", { name: "Reply" }).click();

    const replyDialog = page.getByRole("dialog", { name: `Reply to ${SENDER}` });
    await expect(replyDialog).toBeVisible();
    // Subject prefilled with the thread prefix.
    await expect(replyDialog.getByLabel(/Subject/)).toHaveValue(`Re: ${SUBJECT}`);
    await replyDialog.getByLabel("Message").fill(REPLY_MESSAGE);
    await replyDialog.getByRole("button", { name: "Send reply" }).click();

    // The composer closes; the view dialog refreshes to show the reply state.
    await expect(replyDialog).toBeHidden();
    await expect(dialog).toContainText(/Replied/);

    // The reply lands in the sent log (the stack suppresses real sends) —
    // search by recipient, then enable the Subject column to disambiguate.
    await page.goto("/admin/emails");
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Subject", { exact: true }).check();
    await page.getByRole("button", { name: "Apply" }).click();
    await page.getByLabel("Recipient email").fill(SENDER);
    const sentRow = page.getByRole("row").filter({ hasText: `Re: ${SUBJECT}` });
    await expect(sentRow).toBeVisible();
    await expect(sentRow).toContainText("Sent");
  });

  test("an email with no Subject header shows the (no subject) placeholder", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin/emails?tab=received");
    await page.getByLabel("Sender or subject").fill(SENDERLESS);
    const row = page.getByRole("row").filter({ hasText: SENDERLESS });
    await expect(row).toBeVisible();
    // The list renders a dash where the subject would be.
    await expect(row).not.toContainText("E2E inbox");

    await row.getByRole("button", { name: "View" }).click();
    const dialog = page.getByRole("dialog", { name: `Email from ${SENDERLESS}` });
    await expect(dialog).toContainText("(no subject)");
    await expect(dialog).toContainText(SUBJECTLESS_BODY);
  });

  test("marking as unread puts the email back in the unread filter", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin/emails?tab=received");
    await page.getByLabel("Sender or subject").fill(SUBJECT);
    await page.getByRole("row").filter({ hasText: SUBJECT }).getByRole("button", { name: "View" }).click();

    const dialog = page.getByRole("dialog", { name: `Email from ${SENDER}` });
    await dialog.getByRole("button", { name: "Mark as unread" }).click();
    await expect(page.getByText("Inbox updated")).toBeVisible();

    await page.getByLabel("Close").click();
    await page.getByLabel("Read state filter").selectOption("unread");
    await expect(page.getByRole("row").filter({ hasText: SUBJECT })).toBeVisible();
  });
});
