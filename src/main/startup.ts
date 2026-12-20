import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import type { LocalShell } from "../shared/model";
import {
  selectedProfiles,
  type AppliedEnvironment,
  type TerminalSettings,
  type NotificationSettings,
  type StartupProfile,
  type ShellId,
} from "../shared/terminal-config";
import { resolvedShell, helperPath, resourceRoot } from "./shells";
import { localTerminalEnv } from "./terminal-env";
import { platform } from "./platform";
import type { AgentResume } from "../shared/session-resume";
import { agentResumeCommand } from "./agent-resume";
import { psQuote } from "../shared/powershell";
export { bashPromptMarkers } from "./platform/shared/terminal";

export const shQuote = (value: string) =>
  "'" + value.split("'").join("'\"'\"'") + "'";
export { psQuote };
export const bashFile = (file: string) => platform.terminal.posixPath(file);
export type LaunchSpec = {
  readlineSuggestions?: boolean;
  executable: string;
  args: string[] | string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  snapshot: AppliedEnvironment;
  cleanup: () => void;
  clearResume?: () => void;
};
export function previewEnvironment(
  config: LocalShell,
  settings: TerminalSettings,
): AppliedEnvironment {
  const shell = resolvedShell(config.shell);
  const cwd = config.cwd || settings.cwd || os.homedir();
  if (shell.id === "cmd" && cwd.startsWith("\\\\"))
    throw new Error(
      "cmd는 UNC 시작 폴더를 지원하지 않습니다. PowerShell 또는 Passport Bash를 선택하세요.",
    );
  if (config.needsReview)
    throw new Error(
      "가져온 로컬 터미널입니다. 시작 폴더와 실행 설정을 확인한 뒤 다시 선택하세요.",
    );
  if (!fs.statSync(cwd).isDirectory())
    throw new Error("시작 폴더를 찾을 수 없습니다.");
  const profiles = selectedProfiles(settings, config.profiles);
  const results: string[] = [];
  const unicodeWidth =
    config.unicodeWidth === "macos-zsh" &&
    platform.id === "darwin" &&
    shell.id === "zsh"
      ? "macos-zsh"
      : "unicode11";
  if (config.unicodeWidth === "macos-zsh")
    results.push(
      unicodeWidth === "macos-zsh"
        ? "문자 폭: macOS zsh 호환"
        : "macOS zsh 문자 폭 호환은 이 OS·셸에서 지원하지 않아 기본(Unicode 11)을 사용합니다.",
    );
  const seen = new Set<string>();
  for (const profile of profiles) {
    if (
      !profile.platforms.includes(platform.id) ||
      !profile.shells.includes(shell.id)
    )
      throw new Error(
        `${profile.name}: ${shell.name}에서 지원하지 않는 프로파일입니다.`,
      );
    for (const entry of profile.entries) {
      if (
        entry.kind === "path" &&
        entry.value.includes(platform.terminal.paths.delimiter)
      )
        throw new Error("PATH 항목에 경로 구분자를 넣을 수 없습니다.");
      if (shell.id === "cmd")
        for (const value of [
          profile.name,
          ...(entry.kind === "alias"
            ? [entry.command, ...entry.args]
            : [entry.value]),
        ])
          cmdValue(value);
      const key =
        entry.kind === "path"
          ? `path:${entry.value}`
          : `${entry.kind}:${platform.terminal.profileKey(entry.name)}`;
      results.push(
        `${profile.name} · ${key}${seen.has(key) ? (entry.kind !== "path" && entry.overwrite ? " (앞 항목 덮어쓰기)" : " (충돌 시 생략)") : ""}`,
      );
      seen.add(key);
    }
  }
  return {
    sessionInstanceId: randomUUID(),
    shell: shell.id,
    executable: shell.path,
    cwd,
    profiles: profiles.map(({ id, name, revision }) => ({
      id,
      name,
      revision,
    })),
    results,
    status: "starting",
    agent: config.agent,
    unicodeWidth,
  };
}
function unixEntries(profiles: StartupProfile[], helper: string) {
  const q = shQuote;
  const result = (label: string) => `${q(helper)} result ${q(label)}`;
  return profiles
    .flatMap((p) =>
      p.entries.map((e) => {
        const label = `${p.name} · ${e.kind === "path" ? e.value : e.name}`;
        if (e.kind === "alias") {
          const invoke = ["cd", "pushd", "popd"].includes(e.command)
            ? "builtin"
            : "command";
          const definition = `unalias ${q(e.name)} 2>/dev/null; function ${e.name}() { ${invoke} ${[e.command, ...e.args].map(q).join(" ")} "$@"; }`;
          return `if ${e.overwrite ? "true" : `! type ${q(e.name)} >/dev/null 2>&1`}; then ${definition}; ${result(`${label}: 적용`)}; else ${result(`${label}: 기존 명령 유지`)}; fi`;
        }
        if (e.kind === "env")
          return `if ${e.overwrite ? "true" : `[ -z "\${${e.name}+x}" ]`}; then export ${e.name}=${q(e.value)}; ${result(`${label}: 적용`)}; else ${result(`${label}: 기존 값 유지`)}; fi`;
        const value = q(bashFile(e.value));
        return `case ":$PATH:" in *:${value}:*) ${result(`${label}: 중복 생략`)};; *) export PATH=${e.position === "prepend" ? `${value}:"$PATH"` : `"$PATH":${value}`}; ${result(`${label}: 적용`)};; esac`;
      }),
    )
    .join("\n");
}
// User values are read as data. Alias arguments stay separate even when the
// command is invoked after the startup script has finished.
const powershellProfiles = `param($file, $helper)
$profiles = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($file, [Text.Encoding]::UTF8))
foreach ($profileEntry in $profiles) {
  foreach ($entry in $profileEntry.entries) {
    $name = $entry.name
    $status = '적용'
    switch ($entry.kind) {
      'alias' {
        if ($entry.overwrite -or !(Get-Command -Name $name -ErrorAction SilentlyContinue)) {
          Remove-Item -LiteralPath ("Alias:" + $name) -ErrorAction SilentlyContinue
          $command = $entry.command
          $fixedArgs = @($entry.args)
          Set-Item -LiteralPath ("Function:global:" + $name) -Value ({ & $command @fixedArgs @args }.GetNewClosure())
        } else { $status = '기존 명령 유지' }
      }
      'env' {
        $variable = "Env:" + $name
        if ($entry.overwrite -or !(Test-Path -LiteralPath $variable)) {
          Set-Item -LiteralPath $variable -Value $entry.value
        } else { $status = '기존 값 유지' }
      }
      'path' {
        $name = $entry.value
        if (($env:PATH -split ';') -contains $name) { $status = '중복 생략' }
        elseif ($entry.position -eq 'prepend') { $env:PATH = $name + ';' + $env:PATH }
        else { $env:PATH = $env:PATH + ';' + $name }
      }
    }
    & $helper result ($profileEntry.name + ' · ' + $name + ': ' + $status)
  }
}`;
// cmd expands percent expressions even inside double quotes. Delayed expansion
// is disabled for this launch, and unrepresentable quote/newline input is rejected.
export function cmdValue(value: string) {
  if (/["\r\n\0]/.test(value))
    throw new Error(
      "cmd 프로파일 값에는 큰따옴표나 줄바꿈을 넣을 수 없습니다.",
    );
  return value.replace(/%/g, "%%");
}
function cmdEntries(profiles: StartupProfile[], helper: string) {
  const lines: string[] = [];
  for (const profile of profiles)
    for (const e of profile.entries) {
      const label = `${profile.name} · ${e.kind === "path" ? e.value : e.name}`;
      const result = (text: string) =>
        `"${cmdValue(helper)}" result "${cmdValue(label + ": " + text)}"`;
      if (e.kind === "env")
        lines.push(
          `if ${e.overwrite ? "1==1" : `not defined ${e.name}`} (\r\nset "${e.name}=${cmdValue(e.value)}"\r\n${result("적용")}\r\n) else (\r\n${result("기존 값 유지")}\r\n)`,
        );
      else if (e.kind === "path")
        lines.push(
          `"${cmdValue(helper)}" path-contains "${cmdValue(e.value)}"\r\nif errorlevel 1 (\r\nset "PATH=${e.position === "prepend" ? `${cmdValue(e.value)};%PATH%` : `%PATH%;${cmdValue(e.value)}`}"\r\n${result("적용")}\r\n) else (\r\n${result("중복 생략")}\r\n)`,
        );
      else {
        // Native helper preserves existing macros and escapes doskey placeholders.
        lines.push(
          `"${cmdValue(helper)}" macro "${cmdValue(e.name)}" "${cmdValue(e.command)}" ${e.overwrite ? "1" : "0"} ${e.args.map((a) => `"${cmdValue(a)}"`).join(" ")}`,
        );
      }
    }
  return lines.join("\r\n");
}
export function prepareLaunch(
  config: LocalShell,
  settings: TerminalSettings,
  notifications: NotificationSettings,
  root: string,
  credentials: Record<string, string>,
  snapshot = previewEnvironment(config, settings),
  resume: {
    enabled: boolean;
    agent?: AgentResume;
    skipAgent?: boolean;
    restoreCwd?: boolean;
  } = { enabled: false },
): LaunchSpec {
  const selected = selectedProfiles(settings, config.profiles);
  const env: NodeJS.ProcessEnv = {
    ...localTerminalEnv(),
    ...credentials,
  };
  env.PASSPORT_INIT_FAILED = "0";
  platform.terminal.configureEnvironment(env, snapshot, resourceRoot());
  // Expose the bundled CLI even for a plain shell with no startup profiles.
  // Change only this PTY's environment, including Windows' case-insensitive PATH.
  const helper = helperPath();
  const cliDirectory = path.dirname(helper);
  const pathKey =
    Object.keys(env).find((name) => name.toUpperCase() === "PATH") || "PATH";
  const inheritedPath = env[pathKey] || "";
  for (const key of Object.keys(env))
    if (key.toUpperCase() === "PATH") delete env[key];
  env.PATH = cliDirectory + path.delimiter + inheritedPath;
  const shell = snapshot.shell;
  const suggestions =
    settings.inlineAutosuggestions &&
    (platform.id === "darwin"
      ? shell === "zsh"
      : ["passport-bash", "pwsh", "windows-powershell"].includes(shell));
  const assets = path.join(resourceRoot(), "autosuggestions");
  const readlineSuggestions = suggestions && shell === "passport-bash";
  const editing = path.join(resourceRoot(), "editing");
  const bashEditor = `source ${shQuote(bashFile(path.join(editing, "enable.bash")))} ${shQuote(snapshot.sessionInstanceId)}`;
  const powerShell = shell === "pwsh" || shell === "windows-powershell";
  const psEditor = `& ${psQuote(path.join(editing, "enable.ps1"))} ${psQuote(snapshot.sessionInstanceId)}`;
  // Report at prompt boundaries even without session restoration. Avoid a
  // helper process on every unchanged prompt, and leave the user's prompt intact.
  const unixCwd = `if [[ "\${__passport_last_cwd-}" != "$PWD" ]]; then ${shQuote(bashFile(helper))} cwd && __passport_last_cwd=$PWD; fi`;
  const psCwd = `$global:PassportPreviousPrompt = $function:prompt
$global:__PassportLastCwd = $null
function global:prompt {
  $passportPrompt = & $global:PassportPreviousPrompt
  if ($PWD.Provider.Name -eq 'FileSystem' -and $global:__PassportLastCwd -cne $PWD.ProviderPath) {
    $passportExit = $ExecutionContext.SessionState.PSVariable.GetValue('global:LASTEXITCODE')
    & ${psQuote(helper)} cwd
    if ($LASTEXITCODE -eq 0) { $global:__PassportLastCwd = $PWD.ProviderPath }
    $global:LASTEXITCODE = $passportExit
  }
  $passportPrompt
}`;
  const cmdCwd = `$E]777;passport-cwd;${snapshot.sessionInstanceId};$P$E\\`;
  if (
    !selected.length &&
    !config.agent &&
    !resume.enabled &&
    !suggestions &&
    shell !== "zsh"
  ) {
    // Preserve native Bash login/logout startup. A profile which replaces
    // PROMPT_COMMAND retains ownership; no edit marker means no synthetic input.
    if (shell === "bash" || shell === "passport-bash")
      env.PROMPT_COMMAND = `${env.PROMPT_COMMAND ? env.PROMPT_COMMAND + "; " : ""}${bashEditor}; ${unixCwd}`;
    if (shell === "cmd") env.PROMPT = cmdCwd + (env.PROMPT || "$P$G");
    snapshot.status = "ready";
    return {
      executable: snapshot.executable,
      args:
        snapshot.shell === "cmd"
          ? []
          : powerShell
            ? ["-NoLogo", "-NoExit", "-Command", `${psCwd}\n${psEditor}`]
            : ["-l"],
      cwd: snapshot.cwd,
      env,
      snapshot,
      cleanup: () => {},
    };
  }
  if (!fs.existsSync(helper))
    throw new Error(
      "Passport helper가 없습니다. 앱을 다시 설치하거나 npm run build:helper를 실행하세요.",
    );
  const directory = path.join(root, snapshot.sessionInstanceId);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const write = (name: string, text: string) => {
    const file = path.join(directory, name);
    fs.writeFileSync(file, text, { mode: 0o600 });
    return file;
  };
  const cleanup = () => fs.rmSync(directory, { recursive: true, force: true });
  // Dispatch bare CLI aliases through the same launcher as typed commands.
  // Keep explicit paths and the original profiles untouched.
  const aliasHelper = shell === "passport-bash" ? bashFile(helper) : helper;
  const profiles = selected.map((profile) => ({
    ...profile,
    entries: profile.entries.map((entry) => {
      if (entry.kind !== "alias") return entry;
      const agent = platform.terminal.profileKey(entry.command);
      return agent === "codex" || agent === "claude"
        ? {
            ...entry,
            command: aliasHelper,
            args: ["run", agent, ...entry.args],
          }
        : entry;
    }),
  }));
  const integration = profiles.some(
    (p) => p.integration === "ai-notifications",
  );
  // A prepended CLI directory can precede the bundled launchers. Keep that
  // PATH order for the real executable, and never overwrite a profile alias.
  const prependsPath = profiles.some((p) =>
    p.entries.some((e) => e.kind === "path" && e.position === "prepend"),
  );
  const wrapAgent = (agent: "codex" | "claude") =>
    (prependsPath || (integration && notifications[agent]) || resume.enabled) &&
    !profiles.some((p) =>
      p.entries.some(
        (e) =>
          e.kind === "alias" &&
          e.overwrite &&
          platform.terminal.profileKey(e.name) === agent,
      ),
    );
  env.PASSPORT_RESUME = resume.enabled ? "1" : "0";
  env.PASSPORT_CLAUDE =
    (integration && notifications.claude) || resume.enabled ? "1" : "0";
  env.PASSPORT_CODEX = integration && notifications.codex ? "1" : "0";
  const resumeArgs =
    resume.enabled && resume.agent
      ? agentResumeCommand(resume.agent)
      : undefined;
  if (resumeArgs)
    env.PASSPORT_AGENT_RESUME = write(
      "agent-resume.json",
      JSON.stringify({ ...resume.agent, args: resumeArgs }),
    );
  const launchAgent = resumeArgs
    ? "resume"
    : !resume.skipAgent && config.agent
      ? `run ${config.agent}`
      : "";
  // Hook command text stays stable across runs; credentials only travel via the
  // inherited environment. Claude user settings and trust decisions are untouched.
  const hooks = Object.fromEntries(
    [
      "SessionStart",
      "Stop",
      "PermissionRequest",
      "PreToolUse",
      "Elicitation",
      "ElicitationResult",
      "Notification",
      "UserPromptSubmit",
      "PostToolUse",
      "PostToolUseFailure",
      "StopFailure",
      "SessionEnd",
    ].map((name) => [
      name,
      [
        {
          hooks: [
            {
              type: "command",
              command: `${platform.id === "win32" ? '"' + helper.replaceAll("\\", "/") + '"' : shQuote(helper)} claude-hook`,
              timeout: 1,
            },
          ],
        },
      ],
    ]),
  );
  env.PASSPORT_CLAUDE_SETTINGS = write(
    "claude-settings.json",
    JSON.stringify({ hooks }),
  );
  let args: string[] | string;
  if (shell === "bash" || shell === "zsh" || shell === "passport-bash") {
    const helperUnix = bashFile(helper);
    const q = shQuote;
    let body = unixEntries(profiles, helperUnix) + "\n";
    if (resume.restoreCwd)
      body += `cd -- ${q(bashFile(snapshot.cwd))} || ${q(helperUnix)} result '이전 작업 폴더를 열 수 없습니다.'\n`;
    if (readlineSuggestions)
      body += `source ${q(bashFile(path.join(assets, "enable.bash")))} ${q(helperUnix)} || ${q(helperUnix)} result '인라인 자동완성을 시작하지 못했습니다.'\n`;
    const report = readlineSuggestions
      ? `if [[ -n \${__passport_readline_helper-} ]]; then __passport_readline_prompt; else ${unixCwd}; fi`
      : unixCwd;
    body += `function __passport_cwd() { local passport_status=$?; ${report}; return $passport_status; }\n`;
    body +=
      shell === "zsh"
        ? "autoload -Uz add-zsh-hook\nadd-zsh-hook precmd __passport_cwd\n"
        : `if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == 'declare -a '* ]]; then PROMPT_COMMAND+=(__passport_cwd); else PROMPT_COMMAND="__passport_cwd\${PROMPT_COMMAND:+; $PROMPT_COMMAND}"; fi\n`;
    if (shell === "passport-bash") {
      // User startup may replace PROMPT_COMMAND/PS0. Preserve string and array
      // hooks, and avoid duplicating the inherited marker.
      const prompt = `printf '\\033]133;A;passport=${snapshot.sessionInstanceId}\\007'`;
      const command = `\\e]133;C;passport=${snapshot.sessionInstanceId}\\a`;
      body += `if [[ "\${PROMPT_COMMAND[*]}" != *"133;A;passport=${snapshot.sessionInstanceId}"* ]]; then\nif [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == 'declare -a '* ]]; then PROMPT_COMMAND+=(${shQuote(prompt)}); else PROMPT_COMMAND="\${PROMPT_COMMAND:+$PROMPT_COMMAND; }${prompt}"; fi\nfi\nif [[ "$PS0" != *$'${command}'* ]]; then PS0=$'${command}'"$PS0"; fi\n`;
    }
    for (const agent of ["claude", "codex"] as const)
      if (wrapAgent(agent))
        body += `if ! alias ${agent} >/dev/null 2>&1 && ! typeset -f ${agent} >/dev/null 2>&1; then function ${agent}() { ${q(helperUnix)} run ${agent} "$@"; }; fi\n`;
    if (suggestions && shell === "zsh")
      body += `source ${q(bashFile(path.join(assets, "enable.zsh")))} || ${q(helperUnix)} result '인라인 자동완성을 시작하지 못했습니다.'\n`;
    body +=
      shell === "zsh"
        ? `source ${q(bashFile(path.join(editing, "enable.zsh")))} ${q(snapshot.sessionInstanceId)}\n`
        : `${bashEditor}\n`;
    body += `${q(helperUnix)} ready\n`;
    if (launchAgent) body += `${q(helperUnix)} ${launchAgent}\n`;
    body = `if [ "$PASSPORT_INIT_FAILED" != 1 ]; then\n${body}else\n${q(helperUnix)} result '!error:사용자 시작 파일에서 오류가 발생했습니다. AI 자동 실행을 생략했습니다.'\nfi\n`;
    if (shell === "zsh") {
      // Keep the original ZDOTDIR while sourcing each user file. Capture changes
      // made by .zshenv and restore them before the first prompt / nested shells.
      env.PASSPORT_USER_ZDOTDIR = env.ZDOTDIR || os.homedir();
      env.PASSPORT_HAD_ZDOTDIR = env.ZDOTDIR === undefined ? "0" : "1";
      env.ZDOTDIR = directory;
      const bridge = (file: string, final = false) =>
        `ZDOTDIR="$PASSPORT_USER_ZDOTDIR"\nif [[ -r "$ZDOTDIR/${file}" ]]; then\nif ${q(snapshot.executable)} -f -n "$ZDOTDIR/${file}"; then source "$ZDOTDIR/${file}" || ${q(helperUnix)} result ${q(`${file}: 마지막 명령이 0이 아닌 상태로 끝났습니다.`)}; else PASSPORT_INIT_FAILED=1; fi\nfi\nPASSPORT_USER_ZDOTDIR="\${ZDOTDIR:-$HOME}"\n${final ? 'if [[ "$PASSPORT_HAD_ZDOTDIR" == 0 && "$PASSPORT_USER_ZDOTDIR" == "$HOME" ]]; then unset ZDOTDIR; else ZDOTDIR="$PASSPORT_USER_ZDOTDIR"; fi' : `ZDOTDIR=${q(directory)}`}\n`;
      write(".zshenv", bridge(".zshenv"));
      write(".zprofile", bridge(".zprofile"));
      write(".zshrc", bridge(".zshrc"));
      write(".zlogin", bridge(".zlogin", true) + body);
      args = ["-l", "-i"];
    } else {
      // --rcfile is an interactive shell. Emulate login initialization once,
      // retaining Bash 3.2 and Git for Windows startup order without home writes.
      const read = (file: string) =>
        `if ${q(bashFile(snapshot.executable))} --noprofile --norc -n "${file}"; then . "${file}" || ${q(helperUnix)} result '시작 파일: 마지막 명령이 0이 아닌 상태로 끝났습니다.'; else PASSPORT_INIT_FAILED=1; fi`;
      const init = `if [ -r /etc/profile ]; then ${read("/etc/profile")}; fi\nif [ -r "$HOME/.bash_profile" ]; then ${read("$HOME/.bash_profile")}; elif [ -r "$HOME/.bash_login" ]; then ${read("$HOME/.bash_login")}; elif [ -r "$HOME/.profile" ]; then ${read("$HOME/.profile")}; ${shell === "passport-bash" ? `elif [ -r "$HOME/.bashrc" ]; then ${read("$HOME/.bashrc")}; ` : ""}fi\n`;
      const loader = write("startup.bash", init + body);
      args = ["--rcfile", bashFile(loader), "-i"];
    }
  } else if (shell === "pwsh" || shell === "windows-powershell") {
    let body = "";
    if (profiles.length) {
      const data = write("profiles.json", JSON.stringify(profiles));
      const loader = write("profiles.ps1", "\ufeff" + powershellProfiles);
      body += `& ${psQuote(loader)} ${psQuote(data)} ${psQuote(helper)}\r\n`;
    }
    if (resume.restoreCwd)
      body += `Set-Location -LiteralPath ${psQuote(snapshot.cwd)}\r\n`;
    body += psCwd + "\r\n";
    for (const agent of ["claude", "codex"] as const)
      if (wrapAgent(agent))
        body += `if (!(Test-Path Alias:${agent}) -and !(Test-Path Function:${agent})) { function global:${agent} { & ${psQuote(helper)} run ${agent} @args } }\r\n`;
    if (suggestions)
      body += `try { & ${psQuote(path.join(assets, "powershell", "enable.ps1"))} } catch { & ${psQuote(helper)} result '인라인 자동완성을 시작하지 못했습니다.' }\r\n`;
    body += psEditor + "\r\n";
    body += `& ${psQuote(helper)} ready\r\n`;
    if (launchAgent) body += `& ${psQuote(helper)} ${launchAgent}\r\n`;
    const file = write(
      "startup.ps1",
      "\ufeff" +
        `if ($Error.Count -gt 0) { & ${psQuote(helper)} result '!error:PowerShell 사용자 프로파일 오류를 확인하세요. AI 자동 실행을 생략했습니다.'; return }\r\n` +
        body,
    );
    args = ["-NoLogo", "-NoExit", "-Command", `. ${psQuote(file)}`];
  } else if (shell === "cmd") {
    let body =
      "@echo off\r\nchcp 65001 >nul\r\n" +
      cmdEntries(profiles, helper) +
      "\r\n";
    if (resume.restoreCwd) body += `cd /d "${cmdValue(snapshot.cwd)}"\r\n`;
    body += `if not defined PROMPT set "PROMPT=$P$G"\r\nset "PROMPT=${cmdCwd}%PROMPT%"\r\n`;
    for (const agent of ["claude", "codex"] as const)
      if (wrapAgent(agent))
        body += `"${cmdValue(helper)}" macro ${agent} "${cmdValue(helper)}" 1 run ${agent}\r\n`;
    body += `"${cmdValue(helper)}" ready\r\n`;
    if (launchAgent) body += `"${cmdValue(helper)}" ${launchAgent}\r\n`;
    const file = write("startup.cmd", body);
    env.PASSPORT_STARTUP = file;
    // cmd parses its own quotes. node-pty's argv escaping uses backslashes,
    // which cmd treats as literal characters instead of quote escapes.
    args = '/v:off /s /k ""%PASSPORT_STARTUP%""';
  } else {
    if (profiles.length || config.agent)
      throw new Error(
        "이 로그인 셸은 프로파일·AI 실행을 지원하지 않습니다. zsh 또는 bash를 선택하세요.",
      );
    args = ["-l"];
    snapshot.status = "ready";
  }
  return {
    executable: snapshot.executable,
    cwd: snapshot.cwd,
    args,
    env,
    snapshot,
    readlineSuggestions,
    cleanup,
    clearResume: () => {
      if (env.PASSPORT_AGENT_RESUME)
        fs.rmSync(env.PASSPORT_AGENT_RESUME, { force: true });
    },
  };
}
