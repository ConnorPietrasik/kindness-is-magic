/**
 * ReceivedEmailsTab — the "Received" tab of the admin Emails page
 *
 * The admin inbox: emails sent to the org address, mirrored from the
 * mailbox by the backend's ingestion poller. Filter by sender/subject
 * search and read state; opening a row marks it read and opens the view
 * dialog (which offers reply + an unread toggle). Read-state mutations
 * invalidate the list, the opened email's detail, and the dashboard
 * banner's summary.
 *
 * Rendered by AdminEmails (the page owns the shell, the tabs, and the
 * compose dialog); the table width is applied by the page, not here.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { Fragment, useMemo, useState } from "react";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePagination } from "../hooks/usePagination";
import { useTableWidth } from "../hooks/useTableWidth";
import { adminListReceivedEmails, adminMarkReceivedEmailRead } from "../lib/api";
import { adminReceivedEmail, adminReceivedEmails, adminReceivedUnreadSummary } from "../lib/queryKeys";
import { formatDateTime } from "../lib/utils";
import type { AdminReceivedEmailsListParams, ReceivedEmailSummary } from "../types";
import { Button } from "./Button";
import { Card } from "./Card";
import { DraggableTh } from "./DraggableTh";
import { FilterInput } from "./FilterInput";
import { FilterSelect } from "./FilterSelect";
import { MutationErrors } from "./MutationErrors";
import { Pagination } from "./Pagination";
import { ReceivedEmailViewDialog } from "./ReceivedEmailViewDialog";
import { ResizeTh } from "./ResizeTh";
import { InlineSpinner } from "./Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "./Table";
import { FilterField, TableToolbar, ViewControls } from "./TableToolbar";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 100 };

/* ------------------------------------------------------------------ */
/* Tab                                                                 */
/* ------------------------------------------------------------------ */
export function ReceivedEmailsTab() {
  const queryClient = useQueryClient();
  const pagination = usePagination({ defaultPageSize: 50 });

  const [searchQuery, setSearchQuery] = useState("");
  const [readFilter, setReadFilter] = useState<"all" | "unread" | "read">("all");
  // The row opened in the inbox view dialog (null = closed)
  const [viewingEmail, setViewingEmail] = useState<ReceivedEmailSummary | null>(null);

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminReceivedEmails");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminReceivedEmails", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminReceivedEmails", STATIC_COLUMN_WIDTHS);
  const { fitColumns } = useTableWidth("adminReceivedEmails");
  const emailLabels = columnLabels(defs);

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const debouncedSearch = useDebouncedState(searchQuery, 1000, () => pagination.goToPage(1));

  const listParams = useMemo<AdminReceivedEmailsListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      search: debouncedSearch || undefined,
      unread: readFilter === "all" ? undefined : readFilter === "unread",
    }),
    [pagination.params, apiColumns, debouncedSearch, readFilter]
  );

  const { data: listData, isLoading } = useQuery({
    queryKey: [...adminReceivedEmails, listParams],
    queryFn: () => adminListReceivedEmails(listParams),
    staleTime: 0,
    refetchInterval: 60_000, // the ingestion poller lands new mail without a reload
  });

  // Opening an unread row marks it read — the list, the opened row's detail
  // (the dialog may already be fetching it), and the dashboard banner all
  // refresh from here.
  const markRead = useMutation({
    mutationFn: adminMarkReceivedEmailRead,
    onSuccess: (_result, id) => {
      queryClient.invalidateQueries({ queryKey: adminReceivedEmails });
      queryClient.invalidateQueries({ queryKey: adminReceivedEmail(id) });
      queryClient.invalidateQueries({ queryKey: adminReceivedUnreadSummary });
    },
  });

  const openEmail = (email: ReceivedEmailSummary) => {
    setViewingEmail(email);
    if (email.read_at == null) markRead.mutate(email.id);
  };

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  const emails = listData?.emails ?? [];

  if (isLoading) return <InlineSpinner />;

  // Header cells per column key.
  const emailHeaders: Record<string, React.ReactNode> = {
    from_email: "From",
    subject: "Subject",
    received_at: "Received",
    read_at: "Read",
    replied_at: "Replied",
  };

  return (
    <>
      <MutationErrors mutations={[markRead]} fallback="Could not mark the email read." />

      {/* Info note */}
      <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-800">
        Emails sent to the org address, mirrored from the mailbox. Opening an email marks it read; reply from the email's view.
      </div>

      {/* Filters + view controls (Compose lives in the page header, for all tabs) */}
      <TableToolbar actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminReceivedEmails" />}>
        <FilterField label="Sender or subject" className="min-w-56 flex-1">
          <FilterInput
            className="w-full"
            placeholder="Sender or subject…"
            ariaLabel="Sender or subject"
            value={searchQuery}
            onChange={setSearchQuery}
          />
        </FilterField>

        <FilterField label="Read state">
          <FilterSelect
            ariaLabel="Read state filter"
            value={readFilter}
            onChange={(value) => {
              setReadFilter(value as "all" | "unread" | "read");
              pagination.goToPage(1);
            }}
            options={[
              { value: "all", label: "All" },
              { value: "unread", label: "Unread" },
              { value: "read", label: "Read" },
            ]}
          />
        </FilterField>
      </TableToolbar>

      {/* Table */}
      {emails.length === 0 ? (
        <Card>
          <p className="py-8 text-center text-gray-400">No received emails found.</p>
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
              const unread = email.read_at == null;
              const emailCells: Record<string, React.ReactNode> = {
                from_email: (
                  <Td className={unread ? "font-semibold text-gray-900" : "text-gray-700"}>
                    {unread && (
                      <span
                        className="mr-1.5 inline-block h-2 w-2 rounded-full bg-violet-500 align-middle"
                        role="img"
                        title="Unread"
                        aria-label="Unread"
                      />
                    )}
                    {email.from_name ? `${email.from_name} ` : ""}
                    <span className={unread ? "" : "font-normal text-gray-500"}>{email.from_email}</span>
                  </Td>
                ),
                subject: (
                  <Td className={unread ? "font-semibold text-gray-900" : undefined}>
                    {email.subject ?? <span className="font-normal text-gray-400">—</span>}
                  </Td>
                ),
                received_at: <Td className="text-sm text-gray-500">{formatDateTime(email.received_at)}</Td>,
                read_at: (
                  <Td className="text-sm text-gray-500">
                    {email.read_at ? formatDateTime(email.read_at) : <span className="text-gray-400">Unread</span>}
                  </Td>
                ),
                replied_at: (
                  <Td className="text-sm text-gray-500">
                    {email.replied_at ? formatDateTime(email.replied_at) : <span className="text-gray-400">—</span>}
                  </Td>
                ),
              };
              return (
                <Tr key={email.id}>
                  {displayColumns.map((key) => (
                    <Fragment key={key}>{emailCells[key]}</Fragment>
                  ))}
                  <Td>
                    <Button variant="secondary" onClick={() => openEmail(email)}>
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

      {/* Inbox drill-in — the mirrored email, reply, and unread toggle */}
      <ReceivedEmailViewDialog email={viewingEmail} onClose={() => setViewingEmail(null)} />
    </>
  );
}
