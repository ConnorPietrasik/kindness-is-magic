/**
 * Admin — Emails (sent log · received inbox · campaigns · images · templates · unsubscribes)
 *
 * One page, six tabs: the read-only sent-email audit log, the received
 * inbox (mirrored from the org mailbox), batch email campaigns, the picture
 * library composed emails draw on, the email template gallery, and the
 * unsubscribe blocklist. The active tab is a URL
 * query param (?tab=received | ?tab=campaigns | ?tab=images | ?tab=templates |
 * ?tab=unsubscribes; the log is the default), so every tab deep-links. The
 * templates tab takes a second param, ?template=<key>, which opens and
 * scrolls to one entry; switching tabs drops it.
 *
 * The page owns the shell (header, tablist, per-tab content width) and the
 * generic compose dialog; each tab is a self-contained component under
 * src/components/ that brings its own queries, filters, and mutations.
 */

import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AdminEmailComposer } from "../components/AdminEmailComposer";
import { Button } from "../components/Button";
import { EmailCampaignsTab } from "../components/EmailCampaignsTab";
import { EmailImagesTab } from "../components/EmailImagesTab";
import { EmailTemplatesTab } from "../components/EmailTemplatesTab";
import { EmailUnsubscribesTab } from "../components/EmailUnsubscribesTab";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HeaderBar } from "../components/HeaderBar";
import { ReceivedEmailsTab } from "../components/ReceivedEmailsTab";
import { SentEmailsTab } from "../components/SentEmailsTab";
import { useTableWidth } from "../hooks/useTableWidth";

type EmailTab = "sent" | "received" | "campaigns" | "images" | "templates" | "unsubscribes";

/** Tab order = display order. "sent" is the default (no query param). */
const TABS: { key: EmailTab; label: string }[] = [
  { key: "sent", label: "Sent" },
  { key: "received", label: "Received" },
  { key: "campaigns", label: "Campaigns" },
  { key: "images", label: "Images" },
  { key: "templates", label: "Templates" },
  { key: "unsubscribes", label: "Unsubscribes" },
];

/** Extra query-param values that name a tab ("sent" is the default). */
const TAB_PARAMS: EmailTab[] = ["received", "campaigns", "images", "templates", "unsubscribes"];

function parseTab(raw: string | null): EmailTab {
  return TAB_PARAMS.includes(raw as EmailTab) ? (raw as EmailTab) : "sent";
}

export default function AdminEmails() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [composerOpen, setComposerOpen] = useState(false);

  const tab = parseTab(searchParams.get("tab"));

  // Per-tab table width: each tab honors its Table settings menu's width preference
  // (four table resources, all hooked here so the page can size its wrapper).
  // Templates and Images are the exceptions — a list of previews, not tables,
  // so they keep a fixed prose width instead of a persisted one.
  const { widthClass: campaignWidthClass } = useTableWidth("adminEmailCampaigns");
  const { widthClass: sentWidthClass } = useTableWidth("adminSentEmails");
  const { widthClass: receivedWidthClass } = useTableWidth("adminReceivedEmails");
  const { widthClass: unsubWidthClass } = useTableWidth("adminEmailUnsubscribes");
  const widthClass =
    tab === "templates" || tab === "images"
      ? "max-w-4xl"
      : tab === "campaigns"
        ? campaignWidthClass
        : tab === "sent"
          ? sentWidthClass
          : tab === "received"
            ? receivedWidthClass
            : unsubWidthClass;

  const selectTab = (next: EmailTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "sent") params.delete("tab");
    else params.set("tab", next);
    // A tab's own focus param would outlive the tab it belongs to.
    params.delete("template");
    setSearchParams(params, { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className="mx-auto w-full px-4 py-8 sm:px-6">
        <FitWidthProvider>
          <div className={`mx-auto ${widthClass}`}>
            {/* Header */}
            <div className="mb-6 flex items-center justify-between">
              <h2 className="text-xl font-bold text-violet-950">Emails</h2>
              <Button onClick={() => setComposerOpen(true)}>+ Compose</Button>
            </div>

            {/* Tabs (URL-backed — each tab deep-links via ?tab=) */}
            <div role="tablist" className="mb-6 flex gap-4 border-b border-gray-200">
              {TABS.map(({ key, label }) => (
                <button
                  key={key}
                  role="tab"
                  type="button"
                  id={`email-tab-${key}`}
                  aria-selected={tab === key}
                  aria-controls={tab === key ? `email-tabpanel-${key}` : undefined}
                  onClick={() => tab !== key && selectTab(key)}
                  className={`border-b-2 px-1 py-2 text-sm font-medium transition-colors ${
                    tab === key ? "border-violet-600 text-violet-700" : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div role="tabpanel" id={`email-tabpanel-${tab}`} aria-labelledby={`email-tab-${tab}`}>
              {tab === "sent" && <SentEmailsTab />}
              {tab === "received" && <ReceivedEmailsTab />}
              {tab === "campaigns" && <EmailCampaignsTab />}
              {tab === "images" && <EmailImagesTab />}
              {tab === "templates" && <EmailTemplatesTab />}
              {tab === "unsubscribes" && <EmailUnsubscribesTab />}
            </div>

            {/* Generic compose — no prefill (any recipient) */}
            <AdminEmailComposer open={composerOpen} onClose={() => setComposerOpen(false)} />
          </div>
        </FitWidthProvider>
      </main>
    </div>
  );
}
