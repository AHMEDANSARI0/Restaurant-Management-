import { createAdminClient } from "@/lib/supabase/admin";
import {
  resolvePrintRoute,
  shouldAutoPrintWhenKdsDown,
  type PrintJobKind,
  type PrinterCharset,
  type PrinterKind,
  type PrinterRow,
  type PrintRouteRow,
  type RouteDecision,
} from "@/lib/print/routing-core";

/**
 * Phase 58 — printer routing ka DB hissa.
 *
 * Settings screen printers/routes likhti hai; print route isi se faisla leta hai:
 * kaun sa printer, kaun sa fallback, aur urdu ke liye kaun sa charset.
 */

export type PrintSetup = {
  printers: PrinterRow[];
  routes: PrintRouteRow[];
  kdsDownAuto: boolean;
};

export async function loadPrintSetup(tenantId: string, branchId?: string | null): Promise<PrintSetup> {
  const admin = createAdminClient();

  const [{ data: printers }, { data: routes }, { data: setting }] = await Promise.all([
    admin
      .from("printers")
      .select("id, name, kind, target, paper, charset, is_active, branch_id")
      .eq("tenant_id", tenantId)
      .order("name"),
    admin
      .from("print_routes")
      .select("station, printer_id, fallback_printer_id, print_when_kds_down, priority, branch_id")
      .eq("tenant_id", tenantId)
      .order("priority"),
    admin
      .from("settings")
      .select("value")
      .eq("tenant_id", tenantId)
      .eq("scope", "tenant")
      .eq("key", "print_kds_down_auto")
      .maybeSingle(),
  ]);

  const inBranch = <T extends { branch_id?: string | null }>(row: T): boolean =>
    !branchId || !row.branch_id || row.branch_id === branchId;

  return {
    printers: (printers ?? [])
      .filter((row) => inBranch(row))
      .map((row) => ({
        id: row.id as string,
        name: row.name as string,
        kind: row.kind as PrinterKind,
        target: row.target as string,
        paper: row.paper as PrinterRow["paper"],
        charset: row.charset as PrinterCharset,
        isActive: Boolean(row.is_active),
      })),
    routes: (routes ?? [])
      .filter((row) => inBranch(row))
      .map((row) => ({
        station: row.station as string,
        printerId: row.printer_id as string,
        fallbackPrinterId: (row.fallback_printer_id as string | null) ?? null,
        printWhenKdsDown: Boolean(row.print_when_kds_down),
        priority: Number(row.priority ?? 100),
      })),
    kdsDownAuto: setting?.value === true || setting?.value === "true",
  };
}

/** Print ka faisla (pure function par). */
export async function decidePrintRoute(input: {
  tenantId: string;
  branchId?: string | null;
  kind: PrintJobKind;
  station?: string | null;
  kdsDown?: boolean;
}): Promise<{ decision: RouteDecision; setup: PrintSetup; autoPrint: boolean }> {
  const setup = await loadPrintSetup(input.tenantId, input.branchId);

  const decision = resolvePrintRoute({
    kind: input.kind,
    station: input.station,
    kdsDown: input.kdsDown,
    printers: setup.printers,
    routes: setup.routes,
  });

  const autoPrint = shouldAutoPrintWhenKdsDown({
    kdsDown: Boolean(input.kdsDown),
    tenantAuto: setup.kdsDownAuto,
    routes: setup.routes,
    station: input.station ?? (input.kind === "kot" ? "kitchen" : undefined),
  });

  return { decision, setup, autoPrint };
}

export async function savePrintSetup(input: {
  tenantId: string;
  branchId?: string | null;
  printers: Array<Omit<Partial<PrinterRow>, "id"> & { id?: string | null; name: string; target: string }>;
  routes: PrintRouteRow[];
  kdsDownAuto: boolean;
}): Promise<{ ok: boolean; error: string | null }> {
  const admin = createAdminClient();

  for (const printer of input.printers) {
    const payload = {
      tenant_id: input.tenantId,
      branch_id: input.branchId ?? null,
      name: printer.name,
      kind: printer.kind ?? "escpos",
      target: printer.target,
      paper: printer.paper ?? "80mm",
      charset: printer.charset ?? "pc437",
      is_active: printer.isActive ?? true,
    };

    const { error } = printer.id
      ? await admin.from("printers").update(payload).eq("tenant_id", input.tenantId).eq("id", printer.id)
      : await admin.from("printers").upsert(payload, { onConflict: "tenant_id,name" });

    if (error) return { ok: false, error: error.message };
  }

  // Routes: station ke hisaab se upsert (ek station ka ek route).
  for (const route of input.routes) {
    const { error } = await admin.from("print_routes").upsert(
      {
        tenant_id: input.tenantId,
        branch_id: input.branchId ?? null,
        station: route.station,
        printer_id: route.printerId,
        fallback_printer_id: route.fallbackPrinterId,
        print_when_kds_down: route.printWhenKdsDown,
        priority: route.priority,
      },
      { onConflict: "tenant_id,station" },
    );

    if (error) return { ok: false, error: error.message };
  }

  await admin.from("settings").upsert(
    {
      tenant_id: input.tenantId,
      scope: "tenant",
      scope_id: "",
      key: "print_kds_down_auto",
      value: input.kdsDownAuto,
    },
    { onConflict: "tenant_id,scope,scope_id,key" },
  );

  return { ok: true, error: null };
}

/** Printer test ke liye target (agent ko yahi jata hai). */
export async function printerTargetFor(
  tenantId: string,
  kind: PrintJobKind,
  station?: string | null,
): Promise<{ target: string | null; charset: PrinterCharset; paper: PrinterRow["paper"]; station: string }> {
  const { decision } = await decidePrintRoute({ tenantId, kind, station });

  return {
    target: decision.printer?.target ?? null,
    charset: decision.printer?.charset ?? "pc437",
    paper: decision.printer?.paper ?? "80mm",
    station: decision.station,
  };
}
