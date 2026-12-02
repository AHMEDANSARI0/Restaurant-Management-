"use client";

import { useTr } from "@/lib/i18n/client";

import { useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { applyMapping, guessMapping, missingRequired, parseCsv } from "@/lib/import/csv";
import type { EntitySpec } from "@/lib/import/entities";

export function ImportWizard({
  entities,
  action,
}: {
  entities: EntitySpec[];
  action: (formData: FormData) => void;
}) {
  const tr = useTr();
  const [entityKey, setEntityKey] = useState(entities[0]?.key ?? "categories");
  const [csvText, setCsvText] = useState("");
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [touched, setTouched] = useState(false);
  const [fileName, setFileName] = useState("");
  const [parsing, setParsing] = useState(false);
  const [fileError, setFileError] = useState("");

  const spec = entities.find((entity) => entity.key === entityKey) ?? entities[0];
  const table = useMemo(() => parseCsv(csvText), [csvText]);
  const effectiveMapping = touched ? mapping : table.headers.length > 0 ? guessMapping(table.headers, spec.fields) : mapping;
  const missing = missingRequired(effectiveMapping, spec.fields);
  const mappedRows = useMemo(
    () => applyMapping(table.rows, effectiveMapping, spec.fields),
    [table.rows, effectiveMapping, spec.fields],
  );

  const preview = mappedRows.slice(0, 5);

  function loadFile(file: File | null) {
    if (!file) return;
    setFileName(file.name);
    setFileError("");

    const isExcel = /\.(xlsx|xlsm)$/i.test(file.name);

    if (!isExcel) {
      const reader = new FileReader();
      reader.onload = () => {
        setCsvText(String(reader.result ?? ""));
        setTouched(false);
      };
      reader.readAsText(file);
      return;
    }

    // Excel file: server par parse hoti hai (ZIP+XML), wapas CSV milti hai
    setParsing(true);
    const body = new FormData();
    body.append("file", file);
    fetch("/api/admin/import/parse", { method: "POST", body })
      .then(async (response) => {
        const data = (await response.json()) as { csv?: string; sheet?: string; rowCount?: number; error?: string };
        if (!response.ok || !data.csv) throw new Error(data.error ?? "Excel padhi nahi ja saki");
        setCsvText(data.csv);
        setTouched(false);
      })
      .catch((error: unknown) => {
        setCsvText("");
        setFileError(error instanceof Error ? error.message : "Excel padhi nahi ja saki");
      })
      .finally(() => setParsing(false));
  }

  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="entity" value={entityKey} />
      <input type="hidden" name="fileName" value={fileName} />
      <input type="hidden" name="mapping" value={JSON.stringify(effectiveMapping)} />
      <input type="hidden" name="rows" value={JSON.stringify(mappedRows)} />

      <div>
        <Label htmlFor="entity">{tr("Kya import karna hai?")}</Label>
        <select
          id="entity"
          value={entityKey}
          onChange={(event) => {
            setEntityKey(event.target.value as typeof entityKey);
            setTouched(false);
            setMapping({});
          }}
          className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
        >
          {entities.map((entity) => (
            <option key={entity.key} value={entity.key}>
              {entity.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-muted-foreground">{tr(spec.description)}</p>
        <a
          href={`/api/admin/import/template?entity=${entityKey}`}
          className="mt-2 inline-block text-xs font-medium underline"
        >
          Sample CSV download ({entityKey}-template.csv)
        </a>
      </div>

      <div>
        <Label htmlFor="file">{tr("File chunein (Excel ya CSV)")}</Label>
        <input
          id="file"
          type="file"
          accept=".csv,.xlsx,.xlsm,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(event) => loadFile(event.target.files?.[0] ?? null)}
          className="mt-1 block w-full text-sm"
        />
        <p className="mt-1 text-xs text-muted-foreground">
          {tr("`.xlsx` seedha chal jayegi (pehli sheet) — CSV bhi. Ya neeche paste karein.")}
        </p>
        {parsing && <p className="mt-1 text-xs text-muted-foreground">{tr("Excel padhi ja rahi hai…")}</p>}
        {fileError && <p className="mt-1 text-xs text-destructive">{fileError}</p>}
      </div>

      <div>
        <Label htmlFor="csv">CSV data</Label>
        <textarea
          id="csv"
          value={csvText}
          onChange={(event) => {
            setCsvText(event.target.value);
            setTouched(false);
          }}
          rows={6}
          placeholder={`name,category,price\nZinger Burger,Fast Food,650`}
          className="mt-1 w-full rounded-md border border-input bg-card p-3 font-mono text-xs"
        />
      </div>

      {table.headers.length > 0 && (
        <div className="rounded-md border p-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="outline">{table.rows.length} rows</Badge>
            <Badge variant="outline">{table.headers.length} columns</Badge>
            {missing.length > 0 && <Badge variant="destructive">missing: {missing.join(", ")}</Badge>}
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {spec.fields.map((field) => (
              <div key={field.key}>
                <Label className="text-xs">
                  {field.label}
                  {field.required && <span className="text-destructive"> *</span>}
                </Label>
                <select
                  value={effectiveMapping[field.key] ?? ""}
                  onChange={(event) => {
                    setTouched(true);
                    setMapping({ ...effectiveMapping, [field.key]: event.target.value });
                  }}
                  className="mt-1 h-10 w-full rounded-md border border-input bg-card px-2 text-xs"
                >
                  <option value="">—</option>
                  {table.headers.map((header) => (
                    <option key={header} value={header}>
                      {header}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {preview.length > 0 && (
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    {spec.fields.map((field) => (
                      <th key={field.key} className="py-1 pr-3">
                        {field.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {preview.map((row, index) => (
                    <tr key={index} className="border-t">
                      {spec.fields.map((field) => (
                        <td key={field.key} className="py-1 pr-3">
                          {row[field.key] || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Button type="submit" disabled={parsing || table.rows.length === 0 || missing.length > 0}>
        Preview karein ({table.rows.length} rows)
      </Button>
      <p className="text-xs text-muted-foreground">
        {tr("Preview mein kuch save nahi hota — pehle validation report dekh lein, phir commit karein.")}
      </p>
    </form>
  );
}
