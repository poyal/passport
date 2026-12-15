# Keep Readline in charge of the keyboard. Only report the shell's own
# history and command names at prompt boundaries, over the private helper
# channel already used for cwd. Do not touch user-installed line editors.
if [[ -z ${BLE_VERSION-} && $- == *i* ]]; then
  __passport_readline_helper=$1
  function __passport_readline_prompt {
    local HISTTIMEFORMAT= recent= names=
    # Bash 5.3 captures these builtins without spawning a subshell. Bound
    # the here-string and discard a cut history row instead of suggesting it.
    local LC_ALL=C
    # Xtrace echoes assignment values to the terminal or BASH_XTRACEFD.
    if [[ $- != *x* ]]; then
      if [[ -o history ]]; then recent=${ builtin history 64; }; fi
      # Profile aliases are Bash functions so fixed arguments stay quoted.
      # Enumerate names only. Never run a programmable completion function.
      names=${ builtin compgen -a -b; builtin compgen -A function -X '_*' || :; }
    fi
    if ((${#recent} > 4096)); then
      recent=${recent: -4096}
      if [[ $recent == *$'\n'* ]]; then recent=${recent#*$'\n'}; else recent=; fi
    fi
    if ((${#names} > 2048)); then
      names=${names:0:2048}
      names=${names%$'\n'*}
    fi
    [[ $recent != *$'\037'* ]] || recent=
    [[ $names != *$'\037'* ]] || names=
    "$__passport_readline_helper" bash-prompt <<< "$names"$'\037'"$recent"
  }
fi
