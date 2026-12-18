/**
 * Modal for composing an email campaign or editing one that has not started
 * delivering, with a debounced resolved-count preview. A draft never sends on
 * its own.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { useEmailImageLibrary } from "../hooks/useEmailImageLibrary";
import { useMessageMarkerInsert } from "../hooks/useMessageMarkerInsert";
import {
  adminCreateEmailCampaign,
  adminGetEmailSender,
  adminPreviewEmailCampaign,
  adminSendEmailCampaign,
  adminUpdateEmailCampaign,
} from "../lib/api";
import {
  CUSTOM_EMAIL_DEFAULT_SUBJECT,
  canInsertImageMarker,
  MESSAGE_MAX_LENGTH,
  messageImageTokens,
  missingImageTokens,
  parseMessageBlocks,
} from "../lib/emailPreview";
import { adminEmailCampaignPreview, adminEmailCampaigns, adminEmailSender } from "../lib/queryKeys";
import { formatApiError, formatDateTime, normalizeUpdatePayload } from "../lib/utils";
import { parseManualEmails } from "../lib/validators";
import type { AdminCampaignUpdatePayload, EmailCampaignDetail, RecipientSegment, UserRole } from "../types";
import { Button } from "./Button";
import { Checkbox } from "./Checkbox";
import { DatePicker } from "./DatePicker";
import { EmailImagePicker } from "./EmailImagePicker";
import { EmailPreviewFrame } from "./EmailPreviewFrame";
import { ErrorBox } from "./ErrorBox";
import { FormField } from "./FormField";
import { MessageBlocks } from "./MessageBlocks";

/** Roles offered as checkboxes, in the order shown. */
const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: "donor", label: "Donors" },
  { value: "referrer", label: "Referrers" },
  { value: "family", label: "Families" },
  { value: "purchaser", label: "Purchasers" },
  { value: "delivery", label: "Delivery" },
  { value: "admin", label: "Admins" },
];

/** ``label`` is the full sentence; ``shortLabel`` the table-column form
 * (full label on hover). Values mirror the backend RecipientSegment enum. */
export const SEGMENT_OPTIONS: { value: RecipientSegment; label: string; shortLabel: string }[] = [
  { value: "families_not_submitted_for_review", label: "Families that haven't submitted for review", shortLabel: "Unsubmitted families" },
  {
    value: "referrers_families_not_submitted",
    label: "Referrers with families not yet submitted for review",
    shortLabel: "Referrers with unsubmitted families",
  },
  { value: "donors_unfulfilled_gift_claims", label: "Sponsors with unfulfilled gift sponsorships", shortLabel: "Unfulfilled sponsorships" },
];

/** Breakdown of a resolved preview; a recipient in several selections counts
 * in the winning bucket only. */
function previewBreakdown(preview: {
  by_role: Partial<Record<UserRole, number>>;
  by_segment: Partial<Record<RecipientSegment, number>>;
  manual: number;
}): string {
  const parts: string[] = [];
  for (const { value, label } of ROLE_OPTIONS) {
    const count = preview.by_role[value];
    if (count) parts.push(`${count} ${label.toLowerCase()}`);
  }
  for (const { value, label } of SEGMENT_OPTIONS) {
    const count = preview.by_segment[value];
    if (count) parts.push(`${count} ${label.toLowerCase()}`);
  }
  if (preview.manual) parts.push(`${preview.manual} manual`);
  return parts.join(", ");
}

export interface AdminCampaignDialogProps {
  open: boolean;
  onClose: () => void;
  /** When provided, the dialog edits this campaign (prefilled) instead of creating a new one. */
  campaign?: EmailCampaignDetail;
}

export function AdminCampaignDialog({ open, onClose, campaign }: AdminCampaignDialogProps) {
  // A drag ending on the backdrop fires click there — close only when both
  // pointer-down and pointer-up stayed on the backdrop.
  const backdropPressRef = useRef({ down: false, up: false });

  // Close on Escape only while this dialog is topmost (useDialogEscape).
  useDialogEscape(open, onClose);

  if (!open) return null;

  const handleBackdropClick = (e: React.MouseEvent) => {
    const press = backdropPressRef.current;
    backdropPressRef.current = { down: false, up: false };
    if (e.target === e.currentTarget && press.down && press.up) onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4"
      role="presentation"
      onPointerDown={(e) => {
        backdropPressRef.current.down = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        backdropPressRef.current.up = e.target === e.currentTarget;
      }}
      onClick={handleBackdropClick}
    >
      {/* All state hooks live in the content component (mounted only while
          open, per the ClaimModal pattern) so a conditional early return
          never changes the hook count. Closing unmounts it — the draft
          resets. */}
      <CampaignDialogContent onClose={onClose} campaign={campaign} />
    </div>
  );
}

function CampaignDialogContent({ onClose, campaign }: { onClose: () => void; campaign?: EmailCampaignDetail }) {
  const queryClient = useQueryClient();
  const toast = useToast();

  const isEdit = campaign !== undefined;

  const [selectedRoles, setSelectedRoles] = useState<UserRole[]>(campaign?.roles ?? []);
  const [selectedSegments, setSelectedSegments] = useState<RecipientSegment[]>(campaign?.segments ?? []);
  const [manualEmailsText, setManualEmailsText] = useState((campaign?.extra_emails ?? []).join("\n"));
  const [subject, setSubject] = useState(campaign?.subject ?? "");
  const [message, setMessage] = useState(campaign?.message ?? "");
  // ISO 8601 UTC string, or "" for send-as-soon-as-possible.
  const [scheduledFor, setScheduledFor] = useState(campaign?.scheduled_for ?? "");

  // The debounced selection drives the preview query (a new object per
  // keystroke — React Query hashes the key structurally).
  const selection = useMemo(
    () => ({ roles: selectedRoles, segments: selectedSegments, extra_emails: parseManualEmails(manualEmailsText) }),
    [selectedRoles, selectedSegments, manualEmailsText]
  );
  const debouncedSelection = useDebouncedState(selection, 500);
  const hasSelection =
    debouncedSelection.roles.length > 0 || debouncedSelection.segments.length > 0 || debouncedSelection.extra_emails.length > 0;
  const { data: preview, isError: previewError } = useQuery({
    queryKey: adminEmailCampaignPreview(debouncedSelection),
    queryFn: () => adminPreviewEmailCampaign(debouncedSelection),
    enabled: hasSelection,
  });

  // The configured From line for the preview (env-driven on the server,
  // changes only with a deploy — cache forever).
  const { data: sender } = useQuery({
    queryKey: adminEmailSender,
    queryFn: adminGetEmailSender,
    staleTime: Infinity,
  });

  const blocks = parseMessageBlocks(message);
  const previewTo = preview && preview.total > 0 ? `${preview.total} recipient${preview.total === 1 ? "" : "s"}` : null;

  // Markers the campaign already carried are exempt (an unrelated edit is
  // never blocked by a picture deleted since). While the library is loading
  // or failed, markers aren't flagged.
  const library = useEmailImageLibrary();
  const carriedTokens = useMemo(() => new Set(campaign ? messageImageTokens(campaign.message) : []), [campaign]);
  const checkableTokens = useMemo(() => new Set([...library.tokens, ...carriedTokens]), [library.tokens, carriedTokens]);
  const missingImages = library.isLoading || library.isError ? [] : missingImageTokens(message, checkableTokens);
  const { textareaRef: messageRef, insertMarker } = useMessageMarkerInsert(message, setMessage);
  const [pickerOpen, setPickerOpen] = useState(false);

  // A past time is due now — create sends null, an edit clears the stored
  // time; the backend 422s a past time as-is.
  const sendsLater = scheduledFor !== "" && new Date(scheduledFor).getTime() > Date.now();

  const selectionEmpty = selectedRoles.length === 0 && selectedSegments.length === 0 && parseManualEmails(manualEmailsText).length === 0;
  const messageBlank = message.trim().length === 0;
  const canSave = !selectionEmpty && !messageBlank && missingImages.length === 0;

  /** Minimal patch for edit mode (unchanged fields omitted). */
  const buildPatch = (): AdminCampaignUpdatePayload => {
    if (!campaign) return {};
    // On update, send-ASAP is an explicit clear ("" — null would be a no-op).
    const effectiveScheduledFor = sendsLater ? scheduledFor : "";
    const patch: AdminCampaignUpdatePayload = normalizeUpdatePayload(
      {
        subject,
        message,
        roles: selectedRoles,
        segments: selectedSegments,
        extra_emails: parseManualEmails(manualEmailsText),
        scheduled_for: effectiveScheduledFor,
      },
      {
        subject: campaign.subject,
        message: campaign.message,
        roles: campaign.roles,
        segments: campaign.segments,
        extra_emails: campaign.extra_emails,
        scheduled_for: campaign.scheduled_for,
      }
    );
    return patch;
  };

  const patchEmpty = isEdit && Object.keys(buildPatch()).length === 0;

  // Only drafts get Save & send now; an activated campaign's buttons
  // collapse to Save changes (nothing to persist → disabled).
  const isDraftEdit = isEdit && campaign!.status === "draft";
  const canSaveChanges = isEdit && canSave && !patchEmpty;

  const createMutation = useMutation({
    mutationFn: (asDraft: boolean) =>
      adminCreateEmailCampaign({
        roles: selectedRoles,
        segments: selectedSegments,
        extra_emails: parseManualEmails(manualEmailsText),
        subject: subject.trim() ? subject : null,
        message,
        save_as_draft: asDraft,
        // A past time is due now — send ASAP (null) instead of 422ing.
        scheduled_for: sendsLater ? scheduledFor : null,
      }),
    onSuccess: (created, asDraft) => {
      queryClient.invalidateQueries({ queryKey: adminEmailCampaigns });
      if (asDraft) {
        toast.success(sendsLater ? "Draft saved — it won't send until you send it." : "Draft saved.");
      } else if (sendsLater) {
        // No recipient count — a scheduled campaign finalizes recipients when it sends.
        toast.success(`Campaign scheduled for ${formatDateTime(scheduledFor)} — recipients are finalized when it sends.`);
      } else {
        toast.success(`Campaign queued — ${created.total_recipients} recipient${created.total_recipients === 1 ? "" : "s"}.`);
      }
      onClose();
    },
    onError: (err) => {
      toast.error(formatApiError(err, "Failed to save the campaign."));
    },
  });

  const saveMutation = useMutation({
    mutationFn: async ({ send }: { send: boolean }) => {
      const patch = buildPatch();
      if (Object.keys(patch).length > 0) {
        await adminUpdateEmailCampaign(campaign!.id, patch);
      }
      if (send && campaign!.status === "draft") {
        return adminSendEmailCampaign(campaign!.id);
      }
      return null;
    },
    onSuccess: (sent, { send }) => {
      queryClient.invalidateQueries({ queryKey: adminEmailCampaigns });
      if (send) {
        if (sendsLater) {
          // No recipient count — a scheduled campaign finalizes recipients when it sends.
          toast.success(`Campaign scheduled for ${formatDateTime(scheduledFor)} — recipients are finalized when it sends.`);
        } else {
          toast.success(
            sent
              ? `Campaign queued — ${sent.total_recipients} recipient${sent.total_recipients === 1 ? "" : "s"}.`
              : "The campaign will send as soon as possible."
          );
        }
      } else {
        toast.success("Campaign updated.");
      }
      onClose();
    },
    onError: (err) => {
      toast.error(formatApiError(err, "Failed to update the campaign."));
    },
  });

  const toggleRole = (role: UserRole) => {
    setSelectedRoles((prev) => (prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]));
  };

  const toggleSegment = (segment: RecipientSegment) => {
    setSelectedSegments((prev) => (prev.includes(segment) ? prev.filter((s) => s !== segment) : [...prev, segment]));
  };

  const primaryLabel = !isEdit
    ? sendsLater
      ? "Schedule campaign"
      : "Create campaign"
    : isDraftEdit
      ? sendsLater
        ? "Save & schedule"
        : "Save & send now"
      : "Save changes";

  return (
    <div
      className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "Edit campaign" : "New email campaign"}
    >
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold text-gray-900">{isEdit ? "Edit campaign" : "New email campaign"}</h3>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
          aria-label="Close"
        >
          ✕
        </button>
      </div>

      {/* Single column: form above, preview below. The two-column split
          borrowed from the compose drawer was awkward at this dialog's
          height (both sides scrolling), so the wider max-w-3xl just gives
          the form and the framed preview more room. */}
      <div className="space-y-6">
        <div className="space-y-4">
          <div>
            <span className="mb-1.5 block text-sm font-medium text-gray-700">Send to roles</span>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-3">
              {ROLE_OPTIONS.map(({ value, label }) => (
                <label key={value} className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                  <Checkbox checked={selectedRoles.includes(value)} onChange={() => toggleRole(value)} />
                  {label}
                </label>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-sm font-medium text-gray-700">Send to state groups</span>
            <div className="flex flex-col gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
              {SEGMENT_OPTIONS.map(({ value, label }) => (
                <label key={value} className="flex cursor-pointer items-center gap-2 text-sm text-gray-700">
                  <Checkbox checked={selectedSegments.includes(value)} onChange={() => toggleSegment(value)} />
                  {label}
                </label>
              ))}
            </div>
          </div>

          <FormField
            label="Extra email addresses"
            labelSuffix="(optional)"
            as="textarea"
            fieldProps={{
              value: manualEmailsText,
              onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setManualEmailsText(e.target.value),
              placeholder: "One address per line, or comma-separated…",
              rows: 3,
              autoComplete: "off",
            }}
          />

          <FormField
            label="Subject"
            labelSuffix={isEdit ? undefined : "(optional)"}
            fieldProps={{
              value: subject,
              onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSubject(e.target.value),
              placeholder: CUSTOM_EMAIL_DEFAULT_SUBJECT,
              autoComplete: "off",
              // Keep in sync with subject max_length on the campaign create/update requests (backend/app/schemas.py)
              maxLength: 200,
            }}
          />

          <div>
            <FormField
              label="Message"
              as="textarea"
              fieldProps={{
                ref: messageRef,
                value: message,
                onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setMessage(e.target.value),
                placeholder: "Plain text — blank lines start a new paragraph.",
                rows: 8,
                autoComplete: "off",
                maxLength: MESSAGE_MAX_LENGTH,
              }}
            />
            <div className="mt-1 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setPickerOpen(true)}
                disabled={!canInsertImageMarker(message)}
                className="text-sm font-medium text-violet-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                title="Insert a picture of, say, the dropoff location"
              >
                + Insert image
              </button>
              <span className="text-xs text-gray-400">
                {message.length}/{MESSAGE_MAX_LENGTH}
              </span>
            </div>
            {missingImages.length > 0 && (
              <ErrorBox
                className="mt-2"
                message="This message refers to an image that is no longer in the library — insert a new one or delete that line."
              />
            )}
          </div>

          <DatePicker label="Send at" isOptional value={scheduledFor || null} onChange={setScheduledFor} />
          <p className="-mt-2 text-xs text-gray-500">Leave empty to send as soon as possible.</p>
        </div>

        {/* Preview — the resolved count and the email as the recipients
            will see it (branded frame, the server's rendering rule: line
            breaks and picture markers alike), like the generic compose
            drawer. */}
        <div>
          {/* Recipient preview — a bonus display; a failing preview is
              ignored (the backend re-validates at creation/activation). */}
          <div className="rounded-lg bg-blue-50 px-4 py-2.5 text-sm text-blue-800">
            {hasSelection ? (
              previewError ? (
                "Preview unavailable — check the extra addresses. You can still save the campaign."
              ) : preview ? (
                preview.total === 0 ? (
                  "No matching users — select at least one role or state group, or add an address."
                ) : (
                  <>
                    Will send to <strong>{preview.total}</strong> recipient{preview.total === 1 ? "" : "s"} · {previewBreakdown(preview)}
                  </>
                )
              ) : (
                "Counting recipients…"
              )
            ) : (
              "Select roles, state groups, or add addresses to see how many people will be emailed."
            )}
          </div>

          <EmailPreviewFrame to={previewTo} from={sender ?? null} subject={subject.trim() || CUSTOM_EMAIL_DEFAULT_SUBJECT}>
            {blocks.length > 0 ? (
              <MessageBlocks blocks={blocks} altFor={library.labelFor} />
            ) : (
              <p className="italic text-gray-400">Your message will appear here as you type.</p>
            )}
          </EmailPreviewFrame>

          <p className="mt-4 text-xs text-gray-500">
            {isEdit
              ? "Recipients are finalized when the campaign is sent. You can cancel a campaign any time before it finishes — un-sent recipients are skipped."
              : "Emails are delivered slowly over time so they don't look like spam. You can cancel a campaign any time before it finishes — un-sent recipients are skipped."}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        {!isEdit && (
          <Button
            variant="secondary"
            onClick={() => createMutation.mutate(true)}
            disabled={!canSave}
            loading={createMutation.isPending && createMutation.variables === true}
          >
            Save as draft
          </Button>
        )}
        {isDraftEdit && (
          <Button
            variant="secondary"
            onClick={() => saveMutation.mutate({ send: false })}
            disabled={!canSaveChanges}
            loading={saveMutation.isPending && saveMutation.variables?.send === false}
          >
            Save changes
          </Button>
        )}
        {!isEdit ? (
          <Button
            onClick={() => createMutation.mutate(false)}
            disabled={!canSave}
            loading={createMutation.isPending && createMutation.variables === false}
          >
            {primaryLabel}
          </Button>
        ) : isDraftEdit ? (
          <Button
            onClick={() => saveMutation.mutate({ send: true })}
            disabled={!canSave}
            loading={saveMutation.isPending && saveMutation.variables?.send === true}
          >
            {primaryLabel}
          </Button>
        ) : (
          <Button onClick={() => saveMutation.mutate({ send: false })} disabled={!canSaveChanges} loading={saveMutation.isPending}>
            {primaryLabel}
          </Button>
        )}
      </div>

      <EmailImagePicker open={pickerOpen} onClose={() => setPickerOpen(false)} onInsert={insertMarker} />
    </div>
  );
}
