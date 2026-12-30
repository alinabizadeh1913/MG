"use strict";

const { spawn } = require("node:child_process");

function readWindowsFileClipboard(options = {}) {
  const platform = options.platform || process.platform;
  const spawnImpl = options.spawnImpl || spawn;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 12_000;
  if (platform !== "win32") return Promise.reject(new Error("File clipboard import by keyboard shortcut is currently supported on Windows. Use Import audio to choose a file on this platform."));

  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$ProgressPreference = 'SilentlyContinue'",
    "try {",
    "  Add-Type -AssemblyName System.Windows.Forms",
    "  $collection = [System.Windows.Forms.Clipboard]::GetFileDropList()",
    "  $paths = @()",
    "  if ($null -ne $collection) { foreach ($item in $collection) { if ($item) { $paths += [string]$item } } }",
    "  if ($paths.Count -eq 0) { [Console]::Out.WriteLine('MARGYN_EMPTY') }",
    "  else {",
    "    $encoded = @($paths | ForEach-Object { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_)) })",
    "    $json = ConvertTo-Json -InputObject $encoded -Compress",
    "    [Console]::Out.WriteLine('MARGYN_FILES:' + $json)",
    "  }",
    "} catch {",
    "  $message = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($_.Exception.Message))",
    "  [Console]::Out.WriteLine('MARGYN_ERROR:' + $message)",
    "  exit 2",
    "}",
  ].join("\n");
  const encodedScript = Buffer.from(script, "utf16le").toString("base64");

  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawnImpl("powershell.exe", [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-WindowStyle", "Hidden", "-EncodedCommand", encodedScript,
    ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const finish = (error, paths) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(paths);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish(new Error("Timed out while reading the Windows file clipboard. Copy the audio file again and retry."));
    }, timeoutMs);
    child.stdout?.on("data", (chunk) => { stdout = (stdout + String(chunk)).slice(-128_000); });
    child.stderr?.on("data", (chunk) => { stderr = (stderr + String(chunk)).slice(-8_000); });
    child.once("error", (error) => finish(new Error(`Could not read the file clipboard: ${error.message}`)));
    child.once("close", (code) => {
      if (settled) return;
      const line = stdout.split(/\r?\n/).map((value) => value.trim()).find((value) => value.startsWith("MARGYN_"));
      if (line === "MARGYN_EMPTY") return finish(new Error("The clipboard does not contain a copied file. In File Explorer, copy one audio file, then press Ctrl+Shift+U."));
      if (line?.startsWith("MARGYN_ERROR:")) {
        let reason = "Windows could not read the copied file list.";
        try { reason = Buffer.from(line.slice("MARGYN_ERROR:".length), "base64").toString("utf8") || reason; } catch {}
        return finish(new Error(reason));
      }
      if (line?.startsWith("MARGYN_FILES:")) {
        try {
          const parsed = JSON.parse(line.slice("MARGYN_FILES:".length));
          const values = Array.isArray(parsed) ? parsed : [parsed];
          const paths = values.map((value) => Buffer.from(String(value), "base64").toString("utf8")).filter(Boolean);
          if (!paths.length) return finish(new Error("The clipboard does not contain a copied file."));
          return finish(null, paths);
        } catch { return finish(new Error("The copied file list in the clipboard is malformed.")); }
      }
      finish(new Error(stderr.trim() || `Could not read the Windows file clipboard (exit ${code ?? "unknown"}).`));
    });
  });
}

module.exports = { readWindowsFileClipboard };
