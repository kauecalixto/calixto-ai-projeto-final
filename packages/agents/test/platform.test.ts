import { describe, expect, it } from "vitest";
import { prependPath, shellCommand } from "../src/pty/manager.ts";

describe("terminais em outros sistemas (macOS e Linux)", () => {
  it("macOS/Linux: 'cmd', 'powershell' e 'wsl' do contrato viram o shell de login do sistema", () => {
    for (const shell of ["cmd", "powershell", "wsl"] as const) {
      expect(shellCommand(shell, undefined, "darwin", { SHELL: "/opt/homebrew/bin/fish" })).toEqual({ file: "/opt/homebrew/bin/fish", args: ["-l"] });
      expect(shellCommand(shell, "Ubuntu", "linux", { SHELL: "/usr/bin/zsh" })).toEqual({ file: "/usr/bin/zsh", args: ["-l"] });
    }
  });

  it("sem $SHELL (ou com valor que não é caminho absoluto): zsh no macOS, bash no Linux", () => {
    expect(shellCommand("cmd", undefined, "darwin", {}).file).toBe("/bin/zsh");
    expect(shellCommand("cmd", undefined, "linux", {}).file).toBe("/bin/bash");
    expect(shellCommand("cmd", undefined, "linux", { SHELL: "bash; rm -rf ~" }).file).toBe("/bin/bash");
  });

  it("Windows continua igual: PowerShell, cmd (ComSpec) e wsl com a distribuição", () => {
    expect(shellCommand("powershell", undefined, "win32", {})).toEqual({ file: "powershell.exe", args: ["-NoLogo"] });
    expect(shellCommand("cmd", undefined, "win32", { ComSpec: "C:\Windows\System32\cmd.exe" })).toEqual({ file: "C:\Windows\System32\cmd.exe", args: [] });
    expect(shellCommand("cmd", undefined, "win32", {})).toEqual({ file: "cmd.exe", args: [] });
    expect(shellCommand("wsl", "Ubuntu", "win32", {})).toEqual({ file: "wsl.exe", args: ["-d", "Ubuntu"] });
  });

  it("PATH: ':' como separador no macOS/Linux, ';' no Windows, e uma chave só", () => {
    const unix: Record<string, string> = { PATH: "/usr/bin:/bin" };
    prependPath(unix, "/app/tools", "darwin");
    expect(unix).toEqual({ PATH: "/app/tools:/usr/bin:/bin" });
    const win: Record<string, string> = { Path: "C:\a", PATH: "C:\a" };
    prependPath(win, "C:\tools", "win32");
    expect(Object.keys(win)).toEqual(["Path"]);
    expect(win["Path"]).toBe("C:\tools;C:\a");
    const empty: Record<string, string> = {};
    prependPath(empty, "/t", "linux");
    expect(empty).toEqual({ PATH: "/t" });
  });
});
