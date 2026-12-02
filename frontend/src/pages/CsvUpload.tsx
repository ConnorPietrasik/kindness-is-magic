/**
 * Admin — CSV Import
 *
 * Upload a CSV file to bulk-import referrers, families, people, and users.
 * Shows a sample template and a drag-and-drop / file picker area.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ErrorBox } from "../components/ErrorBox";
import { HeaderBar } from "../components/HeaderBar";
import { MutationErrors } from "../components/MutationErrors";
import { Table, TableBody, TableHead, Td, Th, Tr } from "../components/Table";
import { useToast } from "../context/ToastContext";
import { adminGetCsvSample, adminImportCsv } from "../lib/api";
import { isValidCsvFile, parseCsvSections, validateCsvForImport } from "../lib/csv";
import {
  adminDeletedReferrerFamiliesAll,
  adminFamilies,
  adminFamiliesDropdown,
  adminPackingSlips,
  adminPeople,
  adminReferrerFamiliesAll,
  adminReferrers,
  adminReferrersDropdown,
  adminUsers,
  adminUsersDropdown,
  adminWishCards,
  adminWishes,
} from "../lib/queryKeys";
import type { CsvValidationResult } from "../types";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function CsvUpload() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [showTemplate, setShowTemplate] = useState(false);
  const [template, setTemplate] = useState("");
  const [fetchingTemplate, setFetchingTemplate] = useState(false);
  const [validation, setValidation] = useState<CsvValidationResult | null>(null);

  const importMut = useMutation({
    mutationFn: (text: string) => adminImportCsv(text),
    onSuccess: (data) => {
      setFile(null);
      // Refresh admin list pages so they show newly imported data
      queryClient.invalidateQueries({ queryKey: adminReferrers });
      queryClient.invalidateQueries({ queryKey: adminReferrersDropdown });
      queryClient.invalidateQueries({ queryKey: adminFamilies });
      queryClient.invalidateQueries({ queryKey: adminFamiliesDropdown });
      queryClient.invalidateQueries({ queryKey: adminReferrerFamiliesAll });
      queryClient.invalidateQueries({ queryKey: adminDeletedReferrerFamiliesAll });
      queryClient.invalidateQueries({ queryKey: adminPeople });
      queryClient.invalidateQueries({ queryKey: adminPackingSlips });
      queryClient.invalidateQueries({ queryKey: adminWishCards });
      queryClient.invalidateQueries({ queryKey: adminUsers });
      queryClient.invalidateQueries({ queryKey: adminUsersDropdown });
      queryClient.invalidateQueries({ queryKey: adminWishes });
      const unknown = (data as ImportData).unknown_sections ?? [];
      if (unknown.length > 0) {
        toast.info(`Imported, but unrecognized section(s) were skipped: ${unknown.join(", ")}`);
      } else {
        toast.success("CSV imported successfully");
      }
    },
  });

  function handleFile(inputFile: File | undefined | null) {
    if (!inputFile) return;
    if (!isValidCsvFile(inputFile)) {
      alert("Please select a .csv file.");
      return;
    }
    setFile(inputFile);
    importMut.reset();
    setValidation(null);

    // Client-side validation: read and parse the CSV
    const reader = new FileReader();
    reader.onload = (e: ProgressEvent<FileReader>) => {
      const result = e.target?.result;
      if (typeof result === "string") {
        const sections = parseCsvSections(result);
        setValidation(validateCsvForImport(sections));
      }
    };
    reader.readAsText(inputFile);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragOver(false);
    const dropped = e.dataTransfer.files[0];
    handleFile(dropped);
  }

  function handleSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = e.target.files?.[0];
    handleFile(selected);
  }

  function handleImport() {
    if (!file) return;
    // Block upload if client-side validation found errors
    if (validation && !validation.valid) {
      toast.error("Please fix the CSV errors before importing.");
      return;
    }
    const reader = new FileReader();
    reader.onload = (e: ProgressEvent<FileReader>) => {
      const result = e.target?.result;
      if (typeof result === "string") {
        importMut.mutate(result);
      }
    };
    reader.readAsText(file);
  }

  function fetchTemplate() {
    if (template) {
      setShowTemplate(!showTemplate);
      return;
    }
    setFetchingTemplate(true);
    adminGetCsvSample()
      .then((data) => {
        setTemplate(data.csv_template);
        setShowTemplate(true);
      })
      .catch(() => {
        setTemplate("# Could not load template");
        setShowTemplate(true);
      })
      .finally(() => setFetchingTemplate(false));
  }

  function handleDownloadTemplate() {
    const blob = new Blob([template], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "kindness_import_template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className="mx-auto max-w-[900px] px-4 py-8 sm:px-6">
        {/* Header */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-violet-950">CSV Import</h2>
            <p className="mt-1 text-sm text-gray-500">Bulk-import referrers, families, people, and users from a single CSV file.</p>
          </div>
          <Button variant={showTemplate ? "secondary" : "primary"} onClick={fetchTemplate} loading={fetchingTemplate && !template}>
            {showTemplate ? "Hide template" : "\u{1F4C4} Show template"}
          </Button>
        </div>

        {/* Template preview */}
        {showTemplate && template && (
          <Card className="mb-6">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-violet-950">CSV Template</h3>
              <Button variant="primary" className="px-3 py-1.5 text-xs" onClick={handleDownloadTemplate}>
                {"\u2B07"} Download .csv
              </Button>
            </div>
            <pre className="max-h-[400px] overflow-auto rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs leading-relaxed text-gray-700 whitespace-pre-wrap break-words">
              {template}
            </pre>
          </Card>
        )}

        {/* Upload area */}
        <div
          onDragOver={(e: React.DragEvent) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          className={`cursor-pointer rounded-xl border-2 border-dashed p-10 text-center transition-colors mb-4 ${
            dragOver ? "border-btn-start bg-indigo-50" : "border-gray-300 bg-white"
          }`}
        >
          {!file ? (
            <div>
              <div className="mb-2 text-4xl">{"\u{1F4C1}"}</div>
              <p className="text-gray-500">
                Drag &amp; drop your CSV file here, or{" "}
                <label className="cursor-pointer font-semibold text-btn-start underline">
                  browse
                  <input type="file" accept=".csv" onChange={handleSelect} className="hidden" />
                </label>
              </p>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-3">
              <span className="text-2xl">{"\u{1F4C4}"}</span>
              <div className="text-left">
                <strong className="block text-base text-violet-950">{file.name}</strong>
                <span className="text-xs text-gray-400">{(file.size / 1024).toFixed(1)} KB</span>
              </div>
              <button type="button" onClick={() => setFile(null)} className="ml-2 rounded-md p-1 text-red-600 hover:bg-red-50">
                {"\u2715"}
              </button>
            </div>
          )}
        </div>

        {/* Validation warnings */}
        {validation && validation.warnings.length > 0 && (
          <Card className="mb-4 border-amber-200 bg-amber-50">
            <h3 className="mb-2 text-sm font-semibold text-amber-800">{"\u26A0"} Warnings</h3>
            <ul className="list-disc pl-5 text-sm text-amber-700 space-y-1">
              {validation.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Card>
        )}

        {/* Import button */}
        <div className="mb-6 flex justify-center">
          <Button
            onClick={handleImport}
            disabled={!file || importMut.isPending || validation?.valid === false}
            loading={importMut.isPending}
            className={!file ? "opacity-50" : ""}
          >
            {importMut.isPending ? "Importing\u2026" : "Import CSV"}
          </Button>
        </div>

        {/* Validation errors */}
        {validation && !validation.valid && <ErrorBox message={validation.errors.map((e) => e).join("\n") || "CSV validation failed."} />}

        {/* Validation stats */}
        {validation?.valid && validation.stats.sections > 0 && (
          <Card className="mb-4">
            <div className="flex gap-4 text-sm text-gray-600">
              <span>
                {validation.stats.sections} section{validation.stats.sections !== 1 ? "s" : ""}
              </span>
              <span>
                {validation.stats.totalRows} row{validation.stats.totalRows !== 1 ? "s" : ""}
              </span>
              {validation.stats.unknownSections.length > 0 && (
                <span className="text-amber-600">{validation.stats.unknownSections.length} unknown section(s)</span>
              )}
            </div>
          </Card>
        )}

        {/* Results */}
        {importMut.data != null && <ImportResults data={importMut.data} />}

        {/* Error */}
        <MutationErrors mutations={[importMut]} fallback="Import failed." />
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Results sub-components                                              */
/* ------------------------------------------------------------------ */

interface ImportSummarySection {
  created: number;
  skipped: number;
  errors: number;
}

interface ImportRow {
  row_number: number;
  entity_type: string;
  action: string;
  message: string;
}

interface ImportData {
  summary: {
    referrers: ImportSummarySection;
    families: ImportSummarySection;
    people: ImportSummarySection;
    users: ImportSummarySection;
  };
  rows: ImportRow[];
  unknown_sections?: string[];
}

function ImportResults({ data }: { data: unknown }) {
  const importData = data as ImportData;
  const { summary, rows } = importData;
  const unknownSections = importData.unknown_sections ?? [];

  function sectionStat(label: string, s: ImportSummarySection) {
    return (
      <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-gray-500">{label}</div>
        <div className="flex gap-3 text-lg font-bold">
          <span className="text-green-600" title="Created">
            +{s.created}
          </span>
          <span className="text-amber-600" title="Skipped (already exists)">
            ={s.skipped}
          </span>
          <span className="text-red-600" title="Errors">
            {"\u00d7"}
            {s.errors}
          </span>
        </div>
      </div>
    );
  }

  const hasErrors = rows.some((r) => r.action === "error");

  return (
    <Card className="mt-4">
      <h3 className="mb-4 text-lg font-semibold text-violet-950">Import Results</h3>

      {unknownSections.length > 0 && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {"\u26A0"} Unrecognized section(s) skipped: {unknownSections.join(", ")} — fix the header (e.g. "# referrers") and re-import that
          section.
        </div>
      )}

      {/* Summary grid */}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {sectionStat("Referrers", summary.referrers)}
        {sectionStat("Families", summary.families)}
        {sectionStat("People", summary.people)}
        {sectionStat("Users", summary.users)}
      </div>

      {/* Per-row detail (collapsible) */}
      {rows.length > 0 && <RowDetailTable rows={rows} defaultOpen={hasErrors} />}
    </Card>
  );
}

function RowDetailTable({ rows, defaultOpen }: { rows: ImportRow[]; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);

  const actionColor: Record<string, string> = {
    created: "text-green-600",
    skipped: "text-amber-600",
    error: "text-red-600",
  };

  return (
    <div className="border-t border-gray-200 pt-3">
      <button type="button" onClick={() => setOpen(!open)} className="mb-2 text-sm font-medium text-btn-start hover:underline">
        {open ? "\u25BC" : "\u25B6"} Row details ({rows.length} rows)
      </button>
      {open && (
        <Table>
          <TableHead>
            <Th>Row</Th>
            <Th>Type</Th>
            <Th>Status</Th>
            <Th>Message</Th>
          </TableHead>
          <TableBody>
            {rows.map((r, i) => (
              <Tr key={i}>
                <Td>{r.row_number}</Td>
                <Td>{r.entity_type}</Td>
                <Td className={`font-semibold ${actionColor[r.action] || "text-gray-500"}`}>{r.action}</Td>
                <Td>{r.message}</Td>
              </Tr>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
