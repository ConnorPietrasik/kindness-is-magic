/**
 * EmailUnsubscribesTab — the "Unsubscribes" tab of the admin Emails page
 *
 * The unsubscribe blocklist: people who clicked an unsubscribe link on any
 * app email. Re-subscribing removes their record and restores all app
 * emails for that address.
 *
 * Rendered by AdminEmails (the page owns the shell, the tabs, and the
 * table width); there is no page chrome here.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type React from "react";
import { Fragment, useMemo, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useColumnOrder } from "../hooks/useColumnOrder";
import { useColumnVisibility } from "../hooks/useColumnVisibility";
import { columnLabels, useColumnWidths } from "../hooks/useColumnWidths";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { getPaginationInfo, usePagination } from "../hooks/usePagination";
import { useTableWidth } from "../hooks/useTableWidth";
import { adminListEmailUnsubscribes, adminResubscribeEmail } from "../lib/api";
import { adminEmailUnsubscribes } from "../lib/queryKeys";
import { formatDateTime } from "../lib/utils";
import type { EmailUnsubscribesListParams } from "../types";
import { Button } from "./Button";
import { Card } from "./Card";
import { ConfirmDialog } from "./ConfirmDialog";
import { DraggableTh } from "./DraggableTh";
import { FilterInput } from "./FilterInput";
import { MutationErrors } from "./MutationErrors";
import { Pagination } from "./Pagination";
import { ResizeTh } from "./ResizeTh";
import { InlineSpinner } from "./Spinner";
import { Table, TableBody, TableHead, Td, Tr } from "./Table";
import { FilterField, TableToolbar, ViewControls } from "./TableToolbar";

/** Default widths for fixed columns outside the toggleable registry. */
const STATIC_COLUMN_WIDTHS = { actions: 170 };

/* ------------------------------------------------------------------ */
/* Tab                                                                 */
/* ------------------------------------------------------------------ */
export function EmailUnsubscribesTab() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const pagination = usePagination({ defaultPageSize: 50 });

  const [searchQuery, setSearchQuery] = useState("");
  // Row email whose "Re-subscribe" action is awaiting confirmation (null = closed)
  const [resubscribeConfirm, setResubscribeConfirm] = useState<string | null>(null);

  // Column visibility + user column order
  const { visibleColumns, apiColumns, defs } = useColumnVisibility("adminEmailUnsubscribes");
  const { orderedKeys, reorder, moveToEnd, moveBy, resetOrder, isDefaultOrder } = useColumnOrder("adminEmailUnsubscribes", visibleColumns);
  const { widthFor, resizeProps } = useColumnWidths("adminEmailUnsubscribes", STATIC_COLUMN_WIDTHS);
  const { fitColumns } = useTableWidth("adminEmailUnsubscribes");
  const unsubscribeLabels = columnLabels(defs);

  // Visible columns in the user's custom order (drives header + row render).
  const displayColumns = useMemo(() => orderedKeys.filter((k) => visibleColumns.includes(k)), [orderedKeys, visibleColumns]);

  const debouncedSearch = useDebouncedState(searchQuery, 1000, () => pagination.goToPage(1));

  const listParams = useMemo<EmailUnsubscribesListParams>(
    () => ({
      ...pagination.params,
      columns: apiColumns,
      search: debouncedSearch || undefined,
    }),
    [pagination.params, apiColumns, debouncedSearch]
  );

  const { data: listData, isLoading } = useQuery({
    queryKey: [...adminEmailUnsubscribes, listParams],
    queryFn: () => adminListEmailUnsubscribes(listParams),
    staleTime: 0, // small mutable list — always refetch when viewed (global default is 5min)
  });

  const pageInfo = useMemo(
    () => getPaginationInfo(listData?.total ?? 0, pagination.page, pagination.pageSize),
    [listData?.total, pagination.page, pagination.pageSize]
  );

  const preferences = listData?.preferences ?? [];

  const resubscribeMut = useMutation({
    mutationFn: (email: string) => adminResubscribeEmail(email),
    onSuccess: (_data, email) => {
      toast.success(`Re-subscribed ${email}`);
      queryClient.invalidateQueries({ queryKey: adminEmailUnsubscribes });
    },
  });

  if (isLoading) return <InlineSpinner />;

  // Header cells per column key.
  const unsubscribeHeaders: Record<string, React.ReactNode> = {
    email: "Email",
    unsubscribed_at: "Unsubscribed",
  };

  return (
    <>
      {/* Info note */}
      <div className="mb-6 rounded-xl border border-blue-200 bg-blue-50 px-5 py-3 text-sm text-blue-800">
        People who clicked an unsubscribe link on an app email — no emails go to these addresses until re-subscribed. Useful for mistaken
        clicks and people who changed their mind. If someone unsubscribes again, they reappear here.
      </div>

      {/* Search + view controls */}
      <TableToolbar
        actions={<ViewControls isDefaultOrder={isDefaultOrder} onResetOrder={resetOrder} resourceKey="adminEmailUnsubscribes" />}
      >
        <FilterField label="Email" className="min-w-56 flex-1">
          <FilterInput className="w-full" placeholder="Email…" ariaLabel="Email" value={searchQuery} onChange={setSearchQuery} />
        </FilterField>
      </TableToolbar>

      {/* Table */}
      {preferences.length === 0 ? (
        <Card>
          <p className="py-8 text-center text-gray-400">No unsubscribed emails.</p>
        </Card>
      ) : (
        <Table columns={[...displayColumns.map((key) => widthFor(key)), widthFor("actions")]} fit={fitColumns}>
          <TableHead>
            {displayColumns.map((key) => (
              <DraggableTh key={key} unit={[key]} onReorder={reorder} onMoveBy={moveBy} {...resizeProps(key, unsubscribeLabels[key])}>
                {unsubscribeHeaders[key]}
              </DraggableTh>
            ))}
            <ResizeTh onDropToEnd={moveToEnd} {...resizeProps("actions", "Actions")}>
              Actions
            </ResizeTh>
          </TableHead>
          <TableBody>
            {preferences.map((pref) => {
              const prefCells: Record<string, React.ReactNode> = {
                email: <Td className="font-medium text-gray-900">{pref.email}</Td>,
                unsubscribed_at: <Td className="text-sm text-gray-500">{formatDateTime(pref.unsubscribed_at)}</Td>,
              };
              return (
                <Tr key={pref.email}>
                  {displayColumns.map((key) => (
                    <Fragment key={key}>{prefCells[key]}</Fragment>
                  ))}
                  <Td>
                    <Button variant="secondary" onClick={() => setResubscribeConfirm(pref.email)}>
                      Re-subscribe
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

      {/* Re-subscribe confirmation */}
      <ConfirmDialog
        open={resubscribeConfirm !== null}
        title={
          <>
            Re-subscribe <strong>{resubscribeConfirm}</strong>?
          </>
        }
        description="This removes their unsubscribe record and restores all app emails for that address. If they unsubscribe again, they reappear here."
        onConfirm={() => {
          if (resubscribeConfirm != null) {
            resubscribeMut.mutate(resubscribeConfirm);
            setResubscribeConfirm(null);
          }
        }}
        onCancel={() => setResubscribeConfirm(null)}
        loading={resubscribeMut.isPending}
        confirmLabel="Re-subscribe"
        loadingLabel="Re-subscribing…"
        confirmVariant="success"
      />

      {/* Errors */}
      <MutationErrors mutations={[resubscribeMut]} />
    </>
  );
}
