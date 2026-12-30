"use strict";

const { spawn } = require("node:child_process");
const readline = require("node:readline");
const fs = require("node:fs/promises");

/**
 * Windows file-drop clipboard writer.
 *
 * PowerShell cold-start is the expensive part of the old implementation. Keep
 * one STA PowerShell worker warm while an AI Bridge export is in progress and
 * briefly after the last copy. It is lazy (no permanent background process),
 * serialises clipboard writes, and is disposed on app shutdown / idle timeout.
 */
function createWindowsFileClipboardWriter(options = {}) {
  const platform = options.platform || process.platform;
  const spawnImpl = options.spawnImpl || spawn;
  const idleMs = Number.isFinite(options.idleMs) ? Math.max(1000, options.idleMs) : 15_000;
  const prewarmIdleMs = Number.isFinite(options.prewarmIdleMs) ? Math.max(idleMs, options.prewarmIdleMs) : 60_000;
  const startupTimeoutMs = Number.isFinite(options.startupTimeoutMs) ? options.startupTimeoutMs : 20_000;
  const requestTimeoutMs = Number.isFinite(options.requestTimeoutMs) ? options.requestTimeoutMs : 6_000;
  const retryTimeoutMs = Math.max(requestTimeoutMs, Number.isFinite(options.retryTimeoutMs) ? options.retryTimeoutMs : 12_000);
  const fallbackTimeoutMs = Number.isFinite(options.fallbackTimeoutMs) ? options.fallbackTimeoutMs : 15_000;

  let worker = null;
  let starting = null;
  let idleTimer = null;
  let queue = Promise.resolve();

  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "try { Add-Type -AssemblyName System.Windows.Forms } catch { [Console]::Out.WriteLine('MARGYN_INIT_ERROR:' + $_.Exception.Message); [Console]::Out.Flush(); exit 1 }",
    "[Console]::Out.WriteLine('MARGYN_READY')",
    "[Console]::Out.Flush()",
    "while ($true) {",
    "  $line = [Console]::In.ReadLine()",
    "  if ($null -eq $line) { break }",
    "  try {",
    "    $filePath = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line))",
    "    if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw 'The ZIP file is not available.' }",
    "    $expected = [IO.Path]::GetFullPath($filePath)",
    "    $files = New-Object System.Collections.Specialized.StringCollection",
    "    [void]$files.Add($expected)",
    "    $lastError = $null",
    "    $verified = $false",
    "    for ($attempt = 0; $attempt -lt 5; $attempt++) {",
    "      try {",
    "        [System.Windows.Forms.Clipboard]::SetFileDropList($files)",
    "        Start-Sleep -Milliseconds 80",
    "        $actual = [System.Windows.Forms.Clipboard]::GetFileDropList()",
    "        if ($null -ne $actual) {",
    "          foreach ($candidate in $actual) {",
    "            try { $actualPath = [IO.Path]::GetFullPath([string]$candidate) } catch { continue }",
    "            if ([String]::Equals($actualPath, $expected, [StringComparison]::OrdinalIgnoreCase)) { $verified = $true; break }",
    "          }",
    "        }",
    "        if ($verified) { $lastError = $null; break }",
    "        $lastError = 'Windows accepted the clipboard write but did not retain the ZIP file reference.'",
    "      } catch { $lastError = $_.Exception.Message }",
    "      if ($attempt -lt 4) { Start-Sleep -Milliseconds (100 + (100 * $attempt)) }",
    "    }",
    "    if (-not $verified) { throw $lastError }",
    "    [Console]::Out.WriteLine('MARGYN_OK')",
    "  } catch {",
    "    $message = [string]$_.Exception.Message -replace '[\\r\\n]+', ' '",
    "    if ($message.Length -gt 500) { $message = $message.Substring(0, 500) }",
    "    [Console]::Out.WriteLine('MARGYN_ERR:' + $message)",
    "  }",
    "  [Console]::Out.Flush()",
    "}",
  ].join("\r\n");
  const encodedScript = Buffer.from(script, "utf16le").toString("base64");

  function clearIdleTimer() {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
  }

  function stopWorker(target = worker, reason = new Error("Clipboard worker stopped.")) {
    if (!target || (worker && target !== worker)) return;
    clearIdleTimer();
    if (worker === target) worker = null;
    try { target.readline?.close(); } catch {}
    try { target.child?.stdin?.end(); } catch {}
    try { target.child?.kill(); } catch {}
    for (const job of target.pending.splice(0)) {
      clearTimeout(job.timer);
      job.reject(reason);
    }
  }

  function startWorker() {
    if (platform !== "win32") return Promise.reject(new Error("Direct ZIP-file clipboard transfer is currently supported on Windows only."));
    if (worker && !worker.exited) {
      clearIdleTimer();
      return Promise.resolve(worker);
    }
    if (starting) return starting;

    starting = new Promise((resolve, reject) => {
      let settled = false;
      const failStart = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(startTimer);
        if (worker === current) worker = null;
        try { current.readline?.close(); } catch {}
        try { current.child?.kill(); } catch {}
        reject(error instanceof Error ? error : new Error(String(error || "Could not start clipboard worker.")));
      };
      const child = spawnImpl("powershell.exe", [
        "-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden", "-EncodedCommand", encodedScript,
      ], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      const current = { child, readline: null, pending: [], exited: false, stderr: "" };
      worker = current;
      current.readline = readline.createInterface({ input: child.stdout });
      current.readline.on("line", (line) => {
        if (!settled) {
          if (line === "MARGYN_READY") {
            settled = true;
            clearTimeout(startTimer);
            resolve(current);
          } else if (line.startsWith("MARGYN_INIT_ERROR:")) {
            failStart(new Error(line.slice("MARGYN_INIT_ERROR:".length).trim() || "Windows clipboard support could not be initialized."));
          }
          return;
        }
        const job = current.pending.shift();
        if (!job) return;
        clearTimeout(job.timer);
        if (line === "MARGYN_OK") job.resolve(true);
        else if (line.startsWith("MARGYN_ERR:")) job.reject(new Error(line.slice("MARGYN_ERR:".length) || "Windows clipboard write failed."));
        else job.reject(new Error("Windows clipboard worker returned an unexpected response."));
      });
      child.stderr?.on("data", (chunk) => {
        current.stderr = (current.stderr + String(chunk)).slice(-4000);
      });
      child.once("error", (error) => {
        if (!settled) failStart(error);
        else stopWorker(current, error);
      });
      child.once("exit", (code) => {
        current.exited = true;
        const error = new Error(current.stderr.trim() || `Windows clipboard worker exited (${code ?? "unknown"}).`);
        if (!settled) failStart(error);
        else if (worker === current) stopWorker(current, error);
      });
      const startTimer = setTimeout(() => {
        failStart(new Error("Timed out while starting Windows clipboard support."));
      }, startupTimeoutMs);
    }).finally(() => { starting = null; });

    return starting;
  }

  async function copyWithWorker(filePath, timeoutMs) {
    if (platform !== "win32") throw new Error("Direct ZIP-file clipboard transfer is currently supported on Windows only.");
    await fs.access(filePath);
    const current = await startWorker();
    clearIdleTimer();

    return new Promise((resolve, reject) => {
      const job = {
        resolve: (value) => { resolve(value); scheduleIdleStop(current); },
        reject: (error) => { reject(error); scheduleIdleStop(current); },
        timer: null,
      };
      job.timer = setTimeout(() => {
        const index = current.pending.indexOf(job);
        if (index >= 0) current.pending.splice(index, 1);
        stopWorker(current, new Error("Timed out while placing the ZIP on the clipboard."));
        reject(new Error("Timed out while placing the ZIP on the clipboard."));
      }, timeoutMs);
      current.pending.push(job);
      const line = `${Buffer.from(String(filePath), "utf8").toString("base64")}\n`;
      current.child.stdin.write(line, "utf8", (error) => {
        if (!error) return;
        const index = current.pending.indexOf(job);
        if (index >= 0) current.pending.splice(index, 1);
        clearTimeout(job.timer);
        stopWorker(current, error);
        reject(error);
      });
    });
  }

  // Independent one-shot retry. It uses the same native file-drop API and
  // verifies the exact file path after writing; process exit code alone is not
  // treated as proof that Windows retained the clipboard payload.
  function copyWithSetClipboard(filePath) {
    const encodedPath = Buffer.from(String(filePath), "utf8").toString("base64");
    const command = [
      "$ErrorActionPreference = 'Stop'",
      "$ProgressPreference = 'SilentlyContinue'",
      "try {",
      "  Add-Type -AssemblyName System.Windows.Forms",
      `  $filePath = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encodedPath}'))`,
      "  if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) { throw 'The ZIP file is not available.' }",
      "  $expected = [IO.Path]::GetFullPath($filePath)",
      "  $files = New-Object System.Collections.Specialized.StringCollection",
      "  [void]$files.Add($expected)",
      "  $verified = $false",
      "  $lastError = $null",
      "  for ($attempt = 0; $attempt -lt 5; $attempt++) {",
      "    try {",
      "      [System.Windows.Forms.Clipboard]::SetFileDropList($files)",
      "      Start-Sleep -Milliseconds 100",
      "      $actual = [System.Windows.Forms.Clipboard]::GetFileDropList()",
      "      if ($null -ne $actual) {",
      "        foreach ($candidate in $actual) {",
      "          try { $actualPath = [IO.Path]::GetFullPath([string]$candidate) } catch { continue }",
      "          if ([String]::Equals($actualPath, $expected, [StringComparison]::OrdinalIgnoreCase)) { $verified = $true; break }",
      "        }",
      "      }",
      "      if ($verified) { break }",
      "      $lastError = 'Clipboard verification did not find the requested ZIP.'",
      "    } catch { $lastError = $_.Exception.Message }",
      "    if ($attempt -lt 4) { Start-Sleep -Milliseconds (150 + (100 * $attempt)) }",
      "  }",
      "  if (-not $verified) { throw $lastError }",
      "  exit 0",
      "} catch { [Console]::Error.WriteLine([string]$_.Exception.Message); exit 1 }",
    ].join("\n");
    return new Promise((resolve, reject) => {
      const child = spawnImpl("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")], { windowsHide: true, stdio: "ignore" });
      const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error("Timed out while verifying the ZIP file on the clipboard.")); }, fallbackTimeoutMs);
      child.once("error", (error) => { clearTimeout(timer); reject(error); });
      child.once("exit", (code) => { clearTimeout(timer); if (code === 0) resolve(true); else reject(new Error("Windows could not verify the ZIP file on the clipboard.")); });
    });
  }

  // A busy clipboard is usually released within seconds: retry the warm worker
  // with increasing backoff, then use a fresh STA process as an independent path.
  async function copyNow(filePath) {
    if (platform !== "win32") throw new Error("Direct ZIP-file clipboard transfer is currently supported on Windows only.");
    await fs.access(filePath);
    for (const timeoutMs of [requestTimeoutMs, retryTimeoutMs]) {
      try { return await copyWithWorker(filePath, timeoutMs); }
      catch { stopWorker(); }
    }
    return copyWithSetClipboard(filePath);
  }

  function scheduleIdleStop(target, delay = idleMs) {
    if (!target || target.pending.length) return;
    clearIdleTimer();
    idleTimer = setTimeout(() => stopWorker(target), delay);
    idleTimer.unref?.();
  }

  function copyFileReferenceToClipboard(filePath) {
    const result = queue.then(() => copyNow(filePath));
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  function prewarm() {
    if (platform !== "win32") return Promise.resolve(false);
    return startWorker().then((current) => {
      scheduleIdleStop(current, prewarmIdleMs);
      return true;
    });
  }

  function dispose() {
    clearIdleTimer();
    if (worker) stopWorker(worker, new Error("Application is closing."));
  }

  return { copyFileReferenceToClipboard, prewarm, dispose };
}

module.exports = { createWindowsFileClipboardWriter };
