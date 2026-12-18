/**
 * SentEmailsTab — the "Sent" tab of the admin Emails page
 *
 * Read-only paginated log of every email the app has sent (all kinds and
 * statuses). Filter by recipient search, kind, and status. No mutations —
 * a plain useQuery instead of useCrudManager.
 *
 * Rendered by AdminEmails (the page owns the shell, the tabs, and the
 * compose dialog); the table width is applied by the page, not here.
 */

import { useQuery } from "@tanstack/react-query";
import type React from "react";
import { Fragment, useMemo, useState } from "react";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePagination } from "../hooks/usePagination";
import { useTableWidth } from "../hooks/useTableWidth";
import { adminListSentEmails } from "../lib/api";
import { adminSentEmails } from "../lib/queryKeys";
import { formatDateTime, formatEmailStatus, KIND_LABELS } from "../lib/utils";
import type { AdminEmailsListParams, EmailKind, EmailStatus, SentEmailSummary } from "../types";
import { Button } from "./Button";
import { Card } from "./Card";
import { DraggableTh } from "./DraggableTh";
import { FilterInput } from "./FilterInput";
import { FilterSelect } from "./FilterSelect";
import { Pagination } from "./Pagination";
import { ResizeTh } from "./ResizeTh";
import { SentEmailViewDialog } from "./SentEmailViewDialog";
import { InlineSpinner } from "./Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "./Table";
import { FilterField, TableToolbar, ViewControls } from "./TableToolbar";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 150 };

const STATUS_OPTIONS: EmailStatus[] = ["sent", "failed", "reset"];

/* ------------------------------------------------------------------ */
/* Tab                                                                 */
/* ------------------------------------------------------------------ */
export function SentEmailsTab() {
  const pagination = usePagination({ defaultPageSize: 50 });

  const [searchQuery, setSearchQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<EmailKind | "">("");
  const [statusFilter, setStatusFilter] = useState<EmailStatus | "">("");
  // The row opened in the history view dialog (null = closed)
  const [viewingEmail, setViewingEmail] = useState<SentEmailSummary | null>(null);

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminSentEmails");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminSentEmails", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminSentEmails", STATIC_COLUMN_WIDTHS);
  const { fitColumns } = useTableWidth("adminSentEmails");
  const emailLabels = columnLabels(defs);

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const debouncedSearch = useDebouncedState(searchQuery, 1000, () => pagination.goToPage(1));

  const listParams = useMemo<AdminEmailsListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      search: debouncedSearch || undefined,
      kind: kindFilter || undefined,
      status: statusFilter || undefined,
    }),
    [pagination.params, apiColumns, debouncedSearch, kindFilter, statusFilter]
  );

  const { data: listData, isLoading } = useQuery({
    queryKey: [...adminSentEmails, listParams],
    queryFn: () => adminListSentEmails(listParams),
    staleTime: 0, // read-only audit log — always refetch when viewed (global default is 5min)
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  const emails = listData?.emails ?? [];

  if (isLoading) return <InlineSpinner />;

  // Header cells per column key.
  const emailHeaders: Record<string, React.ReactNode> = {
    recipient_email: "Recipient",
    subject: "Subject",
    kind: "Kind",
    status: "Status",
    sender_name: "Sender",
    sent_at: "Sent",
  };

  return (
    <>
      {/* Info note */}
      <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-800">
        Every email send attempt the app has made. “Reset” rows were cleared by an admin and no longer count toward invite limits.
      </div>

      {/* Filters + view controls (Compose lives in the page header, for all tabs) */}
      <TableToolbar actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminSentEmails" />}>
        <FilterField label="Recipient email" className="min-w-56 flex-1">
          <FilterInput
            className="w-full"
            placeholder="Recipient email…"
            ariaLabel="Recipient email"
            value={searchQuery}
            onChange={setSearchQuery}
          />
        </FilterField>

        <FilterField label="Kind">
          <FilterSelect
            ariaLabel="Kind filter"
            value={kindFilter}
            onChange={(value) => {
              setKindFilter(value as EmailKind | "");
              pagination.goToPage(1);
            }}
            options={[{ value: "", label: "All kinds" }, ...Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))]}
          />
        </FilterField>

        <FilterField label="Status">
          <FilterSelect
            ariaLabel="Status filter"
            value={statusFilter}
            onChange={(value) => {
              setStatusFilter(value as EmailStatus | "");
              pagination.goToPage(1);
            }}
            options={[
              { value: "", label: "All statuses" },
              ...STATUS_OPTIONS.map((s) => ({ value: s, label: formatEmailStatus(s, null) })),
            ]}
          />
        </FilterField>
      </TableToolbar>

      {/* Table */}
      {emails.length === 0 ? (
        <Card>
          <p className="py-8 text-center text-gray-400">No sent emails found.</p>
        </Card>
      ) : (
        <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
          <TableHead>
            {displayColumns.map((key) => (
              <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, emailLabels[key])}>
                {emailHeaders[key]}
              </DraggableTh>
            ))}
            <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
              Actions
            </ResizeTh>
          </TableHead>
          <TableBody>
            {emails.map((email) => {
              const emailCells: Record<string, React.ReactNode> = {
                recipient_email: <Td className="font-medium text-gray-900">{email.recipient_email}</Td>,
                subject: <Td>{email.subject ?? <span className="text-gray-400">—</span>}</Td>,
                kind: <Td>{KIND_LABELS[email.kind]}</Td>,
                status: <Td>{formatEmailStatus(email.status, email.failure_reason)}</Td>,
                sender_name: <Td>{email.sender_name ?? <span className="text-gray-400">—</span>}</Td>,
                sent_at: <Td className="text-sm text-gray-500">{formatDateTime(email.sent_at)}</Td>,
              };
              return (
                <Tr key={email.id}>
                  {displayColumns.map((key) => (
                    <Fragment key={key}>{emailCells[key]}</Fragment>
                  ))}
                  <Td>
                    <Button variant="secondary" onClick={() => setViewingEmail(email)}>
                      View
                    </Button>
                  </Td>
                </Tr>
              );
            })}
          </TableBody>
        </Table>
      )}

      {/* Pagination */}
      <Pagination
        page={pagination.page}
        totalPages={pageInfo.totalPages}
        total={listData?.total ?? 0}
        pageSize={pagination.pageSize}
        onPageChange={pagination.goToPage}
        onPageSizeChange={pagination.setPageSize}
      />

      {/* History drill-in — the saved subject, body, and envelope */}
      <SentEmailViewDialog email={viewingEmail} onClose={() => setViewingEmail(null)} />
    </>
  );
}
