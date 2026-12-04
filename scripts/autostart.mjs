#!/usr/bin/env node
/**
 * Phase 37 — autostart: print agent aur roz ka backup khud chalte rahein.
 *
 *   node scripts/autostart.mjs install      # sajata hai (aik dafa)
 *   node scripts/autostart.mjs status        # chalu hai ya nahi
 *   node scripts/autostart.mjs remove        # hata deta hai
 *   node scripts/autostart.mjs install --printer 192.168.1.50:9100
 *   node scripts/autostart.mjs install --backup-time 02:00 --retention 14
 *
 * Teen platform:
 *   Windows  → Task Scheduler (schtasks) — machine start/logon par
 *   Linux    → systemd --user (agent service + backup timer)
 *   macOS    → launchd LaunchAgent (KeepAlive + calendar interval)
 *
 * Kyun: POS machine par har roz `npm run print:agent` yaad rakhna namumkin hai.
 * Aik dafa install karein, phir bhool jayein.
 */

import { execFile } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NODE = process.execPath;
const PLATFORM = process.platform;

const AGENT_TASK = "RestaurantPOS-PrintAgent";
const BACKUP_TASK = "RestaurantPOS-Backup";

export function parseArgs(argv) {
  const args = {
    command: argv[2] ?? "status",
    printer: process.env.PRINT_PRINTER ?? "",
    backupTime: "02:00",
    retention: "14",
    port: process.env.PRINT_AGENT_PORT ?? "17777",
  };

  for (let index = 3; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--printer") args.printer = value;
    if (flag === "--backup-time") args.backupTime = value;
    if (flag === "--retention") args.retention = value;
    if (flag === "--port") args.port = value;
  }
  return args;
}

function run(command, commandArgs) {
  return new Promise((resolvePromise) => {
    execFile(command, commandArgs, { cwd: ROOT }, (error, stdout, stderr) => {
      resolvePromise({ ok: !error, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

/** node ke saath chalne wali poori command (spaces safe). */
function nodeCommand(script, extra = []) {
  return [NODE, join(ROOT, "scripts", script), ...extra];
}

export function quoteWindows(value) {
  return `"${String(value).replace(/"/g, '\\"')}"`;
}

/** Windows: chhota .cmd wrapper — Task Scheduler isi ko chalata hai. */
export function wrapperScript({ script, extra = [], log }) {
  const command = [quoteWindows(NODE), quoteWindows(join(ROOT, "scripts", script)), ...extra.map(quoteWindows)]
    .join(" ");
  return [
    "@echo off",
    "chcp 65001 >nul",
    `cd /d ${quoteWindows(ROOT)}`,
    `if not exist ${quoteWindows(join(ROOT, "logs"))} mkdir ${quoteWindows(join(ROOT, "logs"))}`,
    `${command} >> ${quoteWindows(join(ROOT, "logs", log))} 2>&1`,
    "",
  ].join("\r\n");
}

/** systemd unit — Linux. */
export function systemdUnit({ description, execArgs, workDir, keepAlive }) {
  return [
    "[Unit]",
    `Description=${description}`,
    "After=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${workDir}`,
    `ExecStart=${execArgs.map((part) => (part.includes(" ") ? `"${part}"` : part)).join(" ")}`,
    keepAlive ? "Restart=always" : "Type=oneshot",
    "RestartSec=5",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

export function systemdTimer({ description, time }) {
  const [hour, minute] = String(time).split(":").map((value) => Number(value));
  return [
    "[Unit]",
    `Description=${description}`,
    "",
    "[Timer]",
    `OnCalendar=*-*-* ${String(hour).padStart(2, "0")}:${String(minute ?? 0).padStart(2, "0")}:00`,
    "Persistent=true",
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n");
}

export function launchdPlist({ label, script, workDir, args = [], keepAlive, hour, minute }) {
  const argumentList = [NODE, join(workDir, "scripts", script), ...args]
    .map((value) => `    <string>${value}</string>`)
    .join("\n");

  const schedule =
    hour === undefined
      ? ""
      : `  <key>StartCalendarInterval</key>\n  <dict>\n    <key>Hour</key><integer>${hour}</integer>\n    <key>Minute</key><integer>${minute ?? 0}</integer>\n  </dict>\n`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${argumentList}
  </array>
  <key>WorkingDirectory</key><string>${workDir}</string>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${join(workDir, "logs", `${label}.log`)}</string>
  <key>StandardErrorPath</key><string>${join(workDir, "logs", `${label}.log`)}</string>
${keepAlive ? "  <key>KeepAlive</key><true/>\n" : ""}${schedule}</dict>
</plist>
`;
}

function agentArgs(args) {
  const list = ["--port", String(args.port)];
  if (args.printer) list.push("--printer", args.printer);
  return list;
}

// ---------------------------------------------------------------- Windows

async function installWindows(args) {
  const logDir = join(ROOT, "logs");
  await mkdir(logDir, { recursive: true });

  const agentWrapper = join(logDir, "print-agent.cmd");
  const backupWrapper = join(logDir, "backup-daily.cmd");

  await writeFile(
    agentWrapper,
    wrapperScript({ script: "print-agent.mjs", extra: agentArgs(args), log: "print-agent.log" }),
    "utf8",
  );
  await writeFile(
    backupWrapper,
    wrapperScript({
      script: "backup-daily.mjs",
      extra: ["--retention", String(args.retention)],
      log: "backup.log",
    }),
    "utf8",
  );

  const results = [];

  // agent: logon par (POS machine din mein band nahi hoti)
  results.push(
    await run("schtasks", [
      "/create", "/f",
      "/tn", AGENT_TASK,
      "/tr", agentWrapper,
      "/sc", "onlogon",
      "/rl", "highest",
    ]),
  );

  // backup: roz raat (machine on ho to Persistent jaisa behaviour schtasks mein nahi —
  // is liye /sc daily + /z? Windows par missed run ka koi seedha flag nahi;
  // agla din chal jayega, retention phir bhi kaam karta hai.)
  results.push(
    await run("schtasks", [
      "/create", "/f",
      "/tn", BACKUP_TASK,
      "/tr", backupWrapper,
      "/sc", "daily",
      "/st", args.backupTime,
      "/rl", "highest",
    ]),
  );

  return results;
}

async function statusWindows() {
  const check = async (name) => {
    const result = await run("schtasks", ["/query", "/tn", name, "/fo", "LIST"]);
    const status = /Status:\s*(.+)/i.exec(result.stdout)?.[1]?.trim();
    return { name, installed: result.ok, status: status ?? (result.ok ? "installed" : "missing") };
  };

  return [await check(AGENT_TASK), await check(BACKUP_TASK)];
}

async function removeWindows() {
  return [
    await run("schtasks", ["/delete", "/f", "/tn", AGENT_TASK]),
    await run("schtasks", ["/delete", "/f", "/tn", BACKUP_TASK]),
  ];
}

// ---------------------------------------------------------------- Linux

function systemdDir() {
  return join(homedir(), ".config", "systemd", "user");
}

async function installLinux(args) {
  const dir = systemdDir();
  await mkdir(dir, { recursive: true });

  await writeFile(
    join(dir, "restaurant-print-agent.service"),
    systemdUnit({
      description: "Restaurant POS print agent (ESC/POS)",
      execArgs: nodeCommand("print-agent.mjs", agentArgs(args)),
      workDir: ROOT,
      keepAlive: true,
    }),
    "utf8",
  );

  await writeFile(
    join(dir, "restaurant-backup.service"),
    systemdUnit({
      description: "Restaurant POS daily backup",
      execArgs: nodeCommand("backup-daily.mjs", ["--retention", String(args.retention)]),
      workDir: ROOT,
      keepAlive: false,
    }),
    "utf8",
  );

  await writeFile(
    join(dir, "restaurant-backup.timer"),
    systemdTimer({ description: "Restaurant POS daily backup timer", time: args.backupTime }),
    "utf8",
  );

  await run("systemctl", ["--user", "daemon-reload"]);
  const agent = await run("systemctl", ["--user", "enable", "--now", "restaurant-print-agent.service"]);
  const backup = await run("systemctl", ["--user", "enable", "--now", "restaurant-backup.timer"]);

  return [agent, backup];
}

async function statusLinux() {
  const check = async (unit) => {
    const result = await run("systemctl", ["--user", "is-active", unit]);
    return { name: unit, installed: existsSync(join(systemdDir(), unit)), status: result.stdout.trim() || "unknown" };
  };
  return [await check("restaurant-print-agent.service"), await check("restaurant-backup.timer")];
}

async function removeLinux() {
  await run("systemctl", ["--user", "disable", "--now", "restaurant-print-agent.service"]);
  await run("systemctl", ["--user", "disable", "--now", "restaurant-backup.timer"]);

  const dir = systemdDir();
  for (const file of ["restaurant-print-agent.service", "restaurant-backup.service", "restaurant-backup.timer"]) {
    await rm(join(dir, file), { force: true });
  }
  await run("systemctl", ["--user", "daemon-reload"]);
  return [{ ok: true, stdout: "removed" }];
}

// ---------------------------------------------------------------- macOS

function launchAgentsDir() {
  return join(homedir(), "Library", "LaunchAgents");
}

async function installMac(args) {
  const dir = launchAgentsDir();
  await mkdir(dir, { recursive: true });
  await mkdir(join(ROOT, "logs"), { recursive: true });

  const [hour, minute] = args.backupTime.split(":").map((value) => Number(value));

  await writeFile(
    join(dir, "com.restaurant.print-agent.plist"),
    launchdPlist({
      label: "com.restaurant.print-agent",
      script: "print-agent.mjs",
      workDir: ROOT,
      args: agentArgs(args),
      keepAlive: true,
    }),
    "utf8",
  );

  await writeFile(
    join(dir, "com.restaurant.backup.plist"),
    launchdPlist({
      label: "com.restaurant.backup",
      script: "backup-daily.mjs",
      workDir: ROOT,
      args: ["--retention", String(args.retention)],
      hour: hour || 2,
      minute: minute || 0,
    }),
    "utf8",
  );

  return [
    await run("launchctl", ["load", "-w", join(dir, "com.restaurant.print-agent.plist")]),
    await run("launchctl", ["load", "-w", join(dir, "com.restaurant.backup.plist")]),
  ];
}

async function statusMac() {
  const result = await run("launchctl", ["list"]);
  const check = (label) => ({
    name: label,
    installed: result.stdout.includes(label),
    status: result.stdout.includes(label) ? "loaded" : "missing",
  });
  return [check("com.restaurant.print-agent"), check("com.restaurant.backup")];
}

async function removeMac() {
  const dir = launchAgentsDir();
  const results = [];
  for (const label of ["com.restaurant.print-agent", "com.restaurant.backup"]) {
    results.push(await run("launchctl", ["unload", "-w", join(dir, `${label}.plist`)]));
    await rm(join(dir, `${label}.plist`), { force: true });
  }
  return results;
}

// ---------------------------------------------------------------- main

function platformCommands() {
  if (PLATFORM === "win32") return { install: installWindows, status: statusWindows, remove: removeWindows };
  if (PLATFORM === "darwin") return { install: installMac, status: statusMac, remove: removeMac };
  return { install: installLinux, status: statusLinux, remove: removeLinux };
}

export async function main(argv = process.argv) {
  const args = parseArgs(argv);
  const commands = platformCommands();

  if (!["install", "status", "remove"].includes(args.command)) {
    console.log("Istemaal: node scripts/autostart.mjs install|status|remove [--printer HOST:PORT]");
    return 1;
  }

  if (args.command === "status") {
    const rows = await commands.status();
    console.log(`\nPlatform: ${PLATFORM}\n`);
    for (const row of rows) {
      console.log(`  ${row.name.padEnd(34)} ${row.installed ? "OK" : "—"}  ${row.status}`);
    }
    console.log("");
    return 0;
  }

  const results = await commands[args.command]?.(args) ?? [];
  const failed = results.filter((result) => !result.ok);

  console.log(`\n${args.command === "install" ? "Install" : "Remove"} (${PLATFORM})\n`);
  for (const result of results) {
    const line = (result.stdout || result.stderr || "").trim().split("\n")[0];
    console.log(`  ${result.ok ? "OK  " : "FAIL"}  ${line}`);
  }

  if (args.command === "install" && failed.length === 0) {
    console.log(`\n  Print agent : har logon/start par (port ${args.port})`);
    console.log(`  Backup      : roz ${args.backupTime}, ${args.retention} copy rakhein`);
    console.log("\n  Dekhein: node scripts/autostart.mjs status\n");
  }

  return failed.length === 0 ? 0 : 1;
}

if (process.argv[1]?.endsWith("autostart.mjs")) {
  process.exitCode = await main();
}
