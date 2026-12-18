/**
 * EmailTemplatesTab — the "Templates" tab of the admin Emails page
 *
 * Every app email the server can send, rendered with example data: a searchable
 * list grouped by who receives it, each entry expanding to the finished email
 * document. Nothing here is sent — the registry is static on the backend
 * (``app/email_examples.py``) and arrives pre-rendered and pre-sorted.
 *
 * The previews are iframes rather than React nodes: the server's document
 * already carries the brand chrome, the table layouts, and the unsubscribe
 * footer exactly as a recipient sees them, and rebuilding 18 of them in
 * TSX would drift the moment a template changes. The iframe is sandboxed with
 * an empty allow-list — no scripts, no same-origin, no navigation — so the
 * HTML renders and nothing else happens. (EmailPreviewFrame is deliberately
 * not used here: it exists for the send paths, which store pre-chrome bodies
 * and let the UI add the chrome.)
 *
 * One entry can be deep-linked with ``?template=<key>`` — opened and scrolled
 * into view. The sent log's drill-in links here for the rows whose body isn't
 * stored, and the param doubles as a shareable pointer to a single email.
 *
 * Rendered by AdminEmails; the page owns the shell and the tabs.
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { adminListEmailTemplates } from "../lib/api";
import { adminEmailTemplates } from "../lib/queryKeys";
import { formatApiError, KIND_LABELS } from "../lib/utils";
import type { EmailTemplateAudience, EmailTemplateExample } from "../types";
import { Button } from "./Button";
import { FilterInput } from "./FilterInput";
import { InlineSpinner } from "./Spinner";

/** Group headings, keyed by the audience the server files the template under. */
const AUDIENCE_LABELS: Record<EmailTemplateAudience, string> = {
  referrer: "Referrers",
  family: "Families",
  donor: "Donors and sponsors",
  account: "Anyone with an account",
  staff: "Staff",
};

interface AudienceGroup {
  audience: EmailTemplateAudience;
  label: string;
  templates: EmailTemplateExample[];
}

/**
 * Group the templates by audience, keeping the payload's order — the backend
 * sorts groups into the order the program runs and entries into the order
 * that recipient meets them, so this only has to preserve what it's given.
 */
function groupByAudience(templates: EmailTemplateExample[]): AudienceGroup[] {
  const groups: AudienceGroup[] = [];
  for (const template of templates) {
    let group = groups.find((g) => g.audience === template.audience);
    if (!group) {
      group = { audience: template.audience, label: AUDIENCE_LABELS[template.audience], templates: [] };
      groups.push(group);
    }
    group.templates.push(template);
  }
  return groups;
}

/** Case-insensitive match across everything a reader might search for. */
function matches(template: EmailTemplateExample, query: string): boolean {
  const haystack = [template.label, template.subject, template.trigger, template.notes ?? ""].join(" ").toLowerCase();
  return haystack.includes(query);
}

/* ------------------------------------------------------------------ */
/* One template                                                        */
/* ------------------------------------------------------------------ */

function TemplateCard({ template, open, onToggle }: { template: EmailTemplateExample; open: boolean; onToggle: () => void }) {
  return (
    // Card is deliberately not used here: it pads its content, and the preview
    // has to reach the card's edges (the header and notes carry their own).
    <div className="overflow-hidden rounded-xl bg-white shadow-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`email-template-${template.key}`}
        className="flex w-full items-start justify-between gap-4 px-6 py-4 text-left"
      >
        <span>
          <span className="block text-sm font-semibold text-gray-900">{template.label}</span>
          <span className="mt-0.5 block text-xs text-gray-500">
            {KIND_LABELS[template.kind]} · Subject: {template.subject}
          </span>
          <span className="mt-1 block text-sm text-gray-600">{template.trigger}</span>
        </span>
        <span aria-hidden="true" className="mt-0.5 shrink-0 text-gray-400">
          {open ? "▴" : "▾"}
        </span>
      </button>

      {open && (
        // scroll-mt clears the sticky header when ?template= scrolls here.
        <div id={`email-template-${template.key}`} className="scroll-mt-(--header-bar-height)">
          {(template.notes || !template.include_unsubscribe_link) && (
            <div className="space-y-1 border-t border-gray-100 px-6 py-3 text-xs text-gray-500">
              {template.notes && <p>{template.notes}</p>}
              {!template.include_unsubscribe_link && <p>No unsubscribe link — this send is exempt from the blocklist.</p>}
            </div>
          )}
          <iframe
            title={`${template.label} preview`}
            sandbox=""
            srcDoc={template.html}
            className="h-[36rem] w-full border-0 border-t border-gray-100 bg-[#f9f9f9]"
          />
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Tab                                                                 */
/* ------------------------------------------------------------------ */

export function EmailTemplatesTab() {
  const [searchParams] = useSearchParams();
  // The deep-linked entry (null = none) — opened below and scrolled to once
  // it has rendered.
  const focusKey = searchParams.get("template");

  const [query, setQuery] = useState("");
  // Keys of the expanded templates — several can be open at once, so a
  // reader can compare two side by side.
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(new Set());

  // Open the deep-linked entry when the param names one.
  useEffect(() => {
    if (!focusKey) return;
    setOpenKeys((prev) => (prev.has(focusKey) ? prev : new Set(prev).add(focusKey)));
  }, [focusKey]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: adminEmailTemplates,
    queryFn: adminListEmailTemplates,
    // A code-defined registry: it only changes with a deploy.
    staleTime: Infinity,
  });

  const filtered = useMemo(() => {
    const templates = data?.templates ?? [];
    const needle = query.trim().toLowerCase();
    return needle ? templates.filter((t) => matches(t, needle)) : templates;
  }, [data, query]);

  const groups = useMemo(() => groupByAudience(filtered), [filtered]);

  // Scroll the deep-linked entry into view once it is open and rendered — the
  // panel only exists while the entry is expanded. Once per arrival —
  // re-scrolling on every render would fight the reader. `openKeys` is a dep
  // (not just focusKey/data) because the entry opens via a state update *after*
  // the other deps settle: with a warm query cache, `data` is already defined
  // on mount, and without it the effect would run once (panel still closed, no
  // element) and never again.
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!focusKey || !data || scrolledFor.current === focusKey || !openKeys.has(focusKey)) return;
    const element = document.getElementById(`email-template-${focusKey}`);
    if (!element) return;
    scrolledFor.current = focusKey;
    element.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [focusKey, data, openKeys]);

  const toggle = (key: string) =>
    setOpenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  if (isLoading) return <InlineSpinner />;

  if (isError || !data) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        <p>{formatApiError(error, "Could not load the email templates.")}</p>
        <Button variant="secondary" className="mt-2" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-gray-500">
          Examples of every email the app sends, rendered with sample data. Custom messages and campaigns aren't listed — they carry
          admin-written text, not a template.
        </p>
        <FilterInput value={query} onChange={setQuery} placeholder="Search templates" ariaLabel="Search templates" className="w-64" />
      </div>

      {groups.length === 0 && (
        <p className="text-sm text-gray-500">{query.trim() ? `No templates match “${query.trim()}”.` : "No email templates to show."}</p>
      )}

      {groups.map((group) => (
        <section key={group.audience}>
          <h3 className="mb-2 text-sm font-semibold text-violet-950">{group.label}</h3>
          <div className="space-y-3">
            {group.templates.map((template) => (
              <TemplateCard
                key={template.key}
                template={template}
                open={openKeys.has(template.key)}
                onToggle={() => toggle(template.key)}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
