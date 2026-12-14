import { access } from "node:fs/promises";
import { constants } from "node:fs";

// Returns true if the file exists and is executable
async function canExec(path: string): Promise<boolean> {
  try {
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

interface ShellCandidate {
  id: string;
  name: string;
  paths: string[];
  args: string[];
}

const WINDOWS_CANDIDATES: ShellCandidate[] = [
  {
    id: "powershell7",
    name: "PowerShell 7",
    paths: [
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
      "C:\\Program Files (x86)\\PowerShell\\7\\pwsh.exe",
      process.env["ProgramFiles"] ? `${process.env["ProgramFiles"]}\\PowerShell\\7\\pwsh.exe` : "",
    ],
    args: ["-NoLogo"],
  },
  {
    id: "powershellwin",
    name: "Windows PowerShell",
    paths: [
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      process.env["SystemRoot"] ? `${process.env["SystemRoot"]}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe` : "",
    ],
    args: ["-NoLogo"],
  },
  {
    id: "cmd",
    name: "Command Prompt",
    paths: [
      process.env["ComSpec"] ?? "C:\\Windows\\System32\\cmd.exe",
      "C:\\Windows\\System32\\cmd.exe",
    ],
    args: [],
  },
  {
    id: "gitbash",
    name: "Git Bash",
    paths: [
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
      process.env["ProgramFiles"] ? `${process.env["ProgramFiles"]}\\Git\\bin\\bash.exe` : "",
    ],
    args: ["--login", "-i"],
  },
  {
    id: "wsl",
    name: "WSL",
    paths: [
      "C:\\Windows\\System32\\wsl.exe",
      process.env["SystemRoot"] ? `${process.env["SystemRoot"]}\\System32\\wsl.exe` : "",
    ],
    args: [],
  },
];

// macOS e Linux: o shell de login do usuário primeiro, depois os de costume.
const UNIX_CANDIDATES: ShellCandidate[] = [
  { id: "login", name: "Shell padrão", paths: [process.env["SHELL"] ?? ""], args: ["-l"] },
  { id: "zsh", name: "zsh", paths: ["/bin/zsh", "/usr/bin/zsh", "/opt/homebrew/bin/zsh"], args: ["-l"] },
  { id: "bash", name: "bash", paths: ["/bin/bash", "/usr/bin/bash", "/opt/homebrew/bin/bash", "/usr/local/bin/bash"], args: ["-l"] },
  { id: "fish", name: "fish", paths: ["/usr/bin/fish", "/usr/local/bin/fish", "/opt/homebrew/bin/fish"], args: ["-l"] },
  { id: "sh", name: "sh", paths: ["/bin/sh"], args: [] },
];

const CANDIDATES: ShellCandidate[] = process.platform === "win32" ? WINDOWS_CANDIDATES : UNIX_CANDIDATES;

export interface DiscoveredShell {
  id: string;
  name: string;
  executable: string;
  args: string[];
  available: boolean;
}

export async function discoverShells(): Promise<{ shells: DiscoveredShell[] }> {
  const results: DiscoveredShell[] = [];
  for (const candidate of CANDIDATES) {
    let found = "";
    for (const p of candidate.paths) {
      if (p && await canExec(p)) {
        found = p;
        break;
      }
    }
    results.push({
      id: candidate.id,
      name: candidate.name,
      executable: found || candidate.paths[0] || "",
      args: candidate.args,
      available: found !== "",
    });
  }
  return { shells: results };
}
