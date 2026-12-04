#!/usr/bin/env node
/**
 * Phase 36 — local print agent (bina kisi npm package ke).
 *
 * Browser se printer tak seedha rasta nahi hota (WebUSB har printer par kaam
 * nahi karta). Is liye ek chhota agent: ye script POS machine par chalti rehti
 * hai, localhost par HTTP sunti hai, aur bytes printer tak pohanchati hai.
 *
 *   node scripts/print-agent.mjs
 *   node scripts/print-agent.mjs --port 17777 --printer 192.168.1.50:9100
 *   node scripts/print-agent.mjs --printer share:POS80      (Windows shared printer)
 *   node scripts/print-agent.mjs --printer "\\\\localhost\\POS80"
 *
 * Endpoints
 *   GET  /health   → { ok, printer, platform }
 *   POST /print    { bytesBase64, printer? } → printer par bhej deta hai
 *   POST /test     { printer? } → chhoti test line print karta hai
 *
 * Printer kis shakl mein:
 *   192.168.1.50:9100      network printer (raw TCP — sab se aam, sab se pakka)
 *   share:POS80            Windows par shared printer (copy /b se)
 *   /dev/usb/lp0           Linux par seedha device
 *
 * Sirf localhost sunti hai (127.0.0.1) — bahar se koi ise nahi chhu sakta.
 */

import { createServer } from "node:http";
import { connect } from "node:net";
import { execFile } from "node:child_process";
import { writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2);

function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

const PORT = Number(arg("port", process.env.PRINT_AGENT_PORT ?? 17777));
const PRINT_TIMEOUT_MS = 8000;

const DEFAULT_PRINTER =
  arg("printer", process.env.PRINT_PRINTER) || process.env.PRINT_PRINTER_HOST || null;

function log(message) {
  process.stdout.write(`${message}\n`);
}

/** "host:port" / "share:NAME" / "\\host\name" / "/dev/usb/lp0" */
export function parsePrinter(target) {
  if (!target) return null;
  const value = String(target).trim();

  if (value.startsWith("share:")) {
    return { kind: "windows-share", name: value.slice(6) };
  }
  if (value.startsWith("\\\\") || value.startsWith("//")) {
    return { kind: "windows-share", name: value };
  }
  if (value.startsWith("/dev/")) {
    return { kind: "device", path: value };
  }

  const match = value.match(/^([^:]+):(\d{1,5})$/);
  if (match) {
    return { kind: "network", host: match[1], port: Number(match[2]) };
  }

  // sirf IP/host diya ho to 9100 (raw printing ka standard port)
  return { kind: "network", host: value, port: 9100 };
}

/** Network printer par raw bytes (port 9100). */
function printNetwork(bytes, target) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: target.host, port: target.port });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`printer ${target.host}:${target.port} ne jawab nahi diya`));
    }, PRINT_TIMEOUT_MS);

    socket.on("connect", () => socket.write(bytes, () => socket.end()));
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** Windows shared printer / Linux device — file likh kar OS ko dein. */
async function printViaFile(bytes, target) {
  const file = join(tmpdir(), `escpos-${randomUUID()}.bin`);
  await writeFile(file, bytes, "latin1");

  try {
    if (target.kind === "device") {
      await run("cp", [file, target.path]);
      return;
    }

    const share = target.name.startsWith("\\\\") ? target.name : `\\\\localhost\\${target.name}`;
    await run("cmd", ["/c", "copy", "/b", file, share], { shell: false });
  } finally {
    await unlink(file).catch(() => {});
  }
}

function run(command, commandArgs, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, commandArgs, options, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

export async function printBytes(bytes, target) {
  const printer = target ?? parsePrinter(DEFAULT_PRINTER);
  if (!printer) throw new Error("koi printer set nahi (--printer ya PRINT_PRINTER)");

  if (printer.kind === "network") await printNetwork(bytes, printer);
  else await printViaFile(bytes, printer);

  return printer;
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 5_000_000) {
        reject(new Error("body bohat bara hai"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

export function createPrintServer() {
  return createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const send = (status, body) => {
      response.writeHead(status, {
        "content-type": "application/json",
        // sirf local app (localhost:3000) ise bulati hai
        "access-control-allow-origin": "http://localhost:3000",
      });
      response.end(JSON.stringify(body));
    };

    if (request.method === "GET" && url.pathname === "/health") {
      send(200, {
        ok: true,
        platform: process.platform,
        printer: DEFAULT_PRINTER ? parsePrinter(DEFAULT_PRINTER) : null,
      });
      return;
    }

    if (request.method === "POST" && (url.pathname === "/print" || url.pathname === "/test")) {
      try {
        const raw = await readBody(request);
        const body = raw ? JSON.parse(raw) : {};

        const bytes =
          url.pathname === "/test"
            ? Buffer.from("\x1b@\x1b\x61\x01Printer theek hai\n\n\n\x1dV\x41\x03", "latin1")
            : Buffer.from(String(body.bytesBase64 ?? ""), "base64");

        if (bytes.length === 0) {
          send(400, { ok: false, error: "bytes khali hain" });
          return;
        }

        const printer = await printBytes(bytes, parsePrinter(body.printer ?? null) ?? undefined);
        send(200, { ok: true, printer, bytes: bytes.length });
      } catch (error) {
        send(500, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    send(404, { ok: false, error: "not_found" });
  });
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));

if (isMain) {
  createPrintServer().listen(PORT, "127.0.0.1", () => {
    log("");
    log("Print agent chalu hai");
    log("-------------------------------------");
    log(`  Sun raha hai : http://127.0.0.1:${PORT}`);
    log(`  Printer      : ${DEFAULT_PRINTER ?? "(set nahi — --printer dein)"}`);
    log("");
    log("  Test:  curl -X POST http://127.0.0.1:17777/test");
    log("  Band:  Ctrl+C");
    log("");
  });
}
