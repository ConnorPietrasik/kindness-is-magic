import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { adminEmailTemplates } from "../lib/queryKeys";
import { formatApiError } from "../lib/utils";
import type { EmailTemplateAudience, EmailTemplateExample, EmailTemplateListResponse } from "../types";
import { EmailTemplatesTab } from "./EmailTemplatesTab";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** A document with the same shape the server wraps every body in. */
const html = (label: string) => `<html><body><h1>Kindness Is Magic</h1><p>${label}</p></body></html>`;

function makeTemplate(overrides: Partial<EmailTemplateExample>): EmailTemplateExample {
  return {
    key: "family-invite",
    label: "Family invite",
    kind: "family_invite",
    audience: "family",
    trigger: "A referrer invites a family to register.",
    subject: "You're invited to join Kindness Is Magic",
    include_unsubscribe_link: true,
    html: html("Family invite"),
    notes: null,
    ...overrides,
  };
}

const responseWith = (...templates: EmailTemplateExample[]): EmailTemplateListResponse => ({ templates });

const wrap = (entry = "/admin/emails?tab=templates", queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) => {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <EmailTemplatesTab />
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("EmailTemplatesTab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("groups the templates by audience and keeps the server's order", async () => {
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(
      responseWith(
        makeTemplate({ key: "referrer-invite", label: "Referrer invite", audience: "referrer" as EmailTemplateAudience }),
        makeTemplate({ key: "family-pending", label: "New family pending", trigger: "A family registers." }),
        makeTemplate({
          key: "family-verified",
          label: "Family verified",
          trigger: "The referrer confirms a family.",
          subject: "Your family has been confirmed",
        }),
        makeTemplate({ key: "password-reset", label: "Password reset", audience: "account", include_unsubscribe_link: false })
      )
    );

    wrap();

    // Groups appear in payload order — the backend sorts them, the tab preserves it.
    await screen.findAllByRole("heading", { level: 3 });
    const headings = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(["Referrers", "Families", "Anyone with an account"]);

    // Entries keep their order inside their group.
    const familiesSection = screen.getByRole("heading", { level: 3, name: "Families" }).parentElement!;
    const entryNames = within(familiesSection)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(entryNames).toHaveLength(2);
    expect(entryNames[0]).toContain("New family pending");
    expect(entryNames[1]).toContain("Family verified");
  });

  it("shows the logged email kind and the example subject on each entry", async () => {
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(
      responseWith(
        makeTemplate({
          key: "claim-confirmation",
          label: "Sponsorship confirmation",
          kind: "claim_confirmation",
          audience: "donor",
          subject: "Sponsorship Confirmation — Family 3-2",
        })
      )
    );

    wrap();

    const entry = await screen.findByRole("button", { name: /Sponsorship confirmation/ });
    expect(entry).toHaveTextContent("Sponsorship Confirmation");
    expect(entry).toHaveTextContent("Subject: Sponsorship Confirmation — Family 3-2");
  });

  it("mounts a sandboxed iframe with the server document when an entry is opened", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(
      responseWith(makeTemplate({ key: "family-invite", label: "Family invite", html: html("Family invite document") }))
    );

    wrap();

    const toggle = await screen.findByRole("button", { name: /Family invite/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTitle("Family invite preview")).not.toBeInTheDocument();

    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // jsdom does not render iframe documents, so assert the hand-off itself:
    // an empty sandbox allow-list (no scripts, no same-origin, no navigation)
    // and the server's HTML passed through untouched.
    const frame = screen.getByTitle("Family invite preview");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("sandbox", "");
    expect(frame.getAttribute("srcdoc")).toContain("Family invite document");
  });

  it("keeps several previews open at once and closes one independently", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(
      responseWith(
        makeTemplate({ key: "one", label: "First template", html: html("one") }),
        makeTemplate({ key: "two", label: "Second template", trigger: "Another trigger.", html: html("two") })
      )
    );

    wrap();

    await user.click(await screen.findByRole("button", { name: /First template/ }));
    await user.click(screen.getByRole("button", { name: /Second template/ }));

    expect(screen.getAllByTitle(/preview$/)).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: /First template/ }));
    expect(screen.getAllByTitle(/preview$/)).toHaveLength(1);
  });

  it("notes the caveat and the missing unsubscribe footer on an entry", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(
      responseWith(
        makeTemplate({
          key: "payment-confirmed",
          label: "Payment confirmed",
          kind: "payment_confirmed",
          audience: "donor",
          trigger: "A payment is applied.",
          include_unsubscribe_link: false,
          notes: "Off by default (SEND_PAYMENT_CONFIRMED_EMAIL).",
        })
      )
    );

    wrap();

    await user.click(await screen.findByRole("button", { name: /Payment confirmed/ }));

    expect(screen.getByText("Off by default (SEND_PAYMENT_CONFIRMED_EMAIL).")).toBeInTheDocument();
    expect(screen.getByText(/No unsubscribe link/)).toBeInTheDocument();
  });

  it("filters entries by label, subject, trigger, and notes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(
      responseWith(
        makeTemplate({ key: "family-invite", label: "Family invite", subject: "You're invited" }),
        makeTemplate({
          key: "payment-expired",
          label: "Payment expired",
          audience: "donor",
          trigger: "Unpaid sponsorships are swept.",
          notes: "Carries the reassurance line.",
          subject: "Your window has closed",
        })
      )
    );

    wrap();
    await screen.findByRole("button", { name: /Family invite/ });

    await user.type(screen.getByLabelText("Search templates"), "swept");
    expect(screen.queryByRole("button", { name: /Family invite/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Payment expired/ })).toBeInTheDocument();

    await user.clear(screen.getByLabelText("Search templates"));
    await user.type(screen.getByLabelText("Search templates"), "You're invited");
    expect(screen.getByRole("button", { name: /Family invite/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Payment expired/ })).not.toBeInTheDocument();
  });

  it("opens and scrolls to the entry named by ?template=", async () => {
    // jsdom has no layout — record where the scroll was aimed instead
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(
      responseWith(
        makeTemplate({ key: "family-invite", label: "Family invite" }),
        makeTemplate({
          key: "payment-expired",
          label: "Payment expired",
          audience: "donor",
          trigger: "Unpaid sponsorships are swept.",
          html: html("Payment expired document"),
        })
      )
    );

    wrap("/admin/emails?tab=templates&template=payment-expired");

    // The deep-linked entry is open, the others are not
    const focused = await screen.findByRole("button", { name: /Payment expired/ });
    expect(focused).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTitle("Payment expired preview")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Family invite/ })).toHaveAttribute("aria-expanded", "false");

    // ...and brought into view — the deep-linked entry's own panel
    await waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrolled[0]).toBe(document.getElementById("email-template-payment-expired"));
  });

  it("scrolls to the deep-linked entry even when the registry was already cached", async () => {
    // A previous visit to this tab in the same session leaves the registry in
    // the query cache (staleTime: Infinity), so `data` is defined on the very
    // first render — the scroll must not wait for a refetch that never comes.
    const scrolled: Element[] = [];
    vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
      scrolled.push(this);
    });

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(
      adminEmailTemplates,
      responseWith(
        makeTemplate({}),
        makeTemplate({
          key: "payment-expired",
          label: "Payment expired",
          audience: "donor",
          trigger: "Unpaid sponsorships are swept.",
          html: html("Payment expired document"),
        })
      )
    );

    wrap("/admin/emails?tab=templates&template=payment-expired", queryClient);

    const focused = await screen.findByRole("button", { name: /Payment expired/ });
    await waitFor(() => expect(focused).toHaveAttribute("aria-expanded", "true"));

    await waitFor(() => expect(scrolled).toHaveLength(1));
    expect(scrolled[0]).toBe(document.getElementById("email-template-payment-expired"));
  });

  it("says so when nothing matches", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(responseWith(makeTemplate({})));

    wrap();

    await user.type(await screen.findByLabelText("Search templates"), "nonexistent");
    expect(screen.getByText(/No templates match/)).toHaveTextContent("nonexistent");
  });

  it("explains why freeform sends are absent", async () => {
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(responseWith(makeTemplate({})));

    wrap();

    expect(await screen.findByText(/Custom messages and campaigns aren't listed/)).toBeInTheDocument();
  });

  it("offers a retry when the registry fails to load", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(api, "adminListEmailTemplates").mockRejectedValue(new Error("boom"));

    wrap();

    expect(await screen.findByText(formatApiError(new Error("boom"), ""))).toBeInTheDocument();

    spy.mockResolvedValue(responseWith(makeTemplate({ label: "Family invite" })));
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("button", { name: /Family invite/ })).toBeInTheDocument();
  });
});
