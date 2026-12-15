# Sourced after interactive startup. Keep the user's keymaps and prompt.
__passport_edit_status=$?
[[ $- == *i* ]] || return
if [[ ${__passport_edit_session-} != "$1" ]]; then
  __passport_edit_session=$1
  __passport_edit_kind=bash
  if (( BASH_VERSINFO[0] < 4 || BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] < 4 )); then
    if [[ -n $(trap -p DEBUG) ]]; then __passport_edit_kind=disabled; else __passport_edit_kind=bash-legacy; fi
  fi
fi
[[ $__passport_edit_kind != disabled ]] || return "$__passport_edit_status"
if [[ ${__passport_edit_bound-} != "$1" ]]; then
  __passport_edit_bound=$1
  __passport_edit_prompt_kind=$__passport_edit_kind
  __passport_edit_line() {
    local left=${READLINE_LINE:0:READLINE_POINT}
    local remove=${left##*$'\n'}
    READLINE_LINE=${left%"$remove"}${READLINE_LINE:READLINE_POINT}
    (( READLINE_POINT -= ${#remove} )) || :
  }
  if [[ -n ${BLE_VERSION-} ]] && declare -F ble-bind >/dev/null; then
    __passport_edit_prompt_kind=ble
    function ble/widget/passport-clear { ble/widget/kill-backward-text; ble/widget/kill-forward-text; }
    # Read one decimal distance, terminated by ';', as part of a single widget.
    # Sending one key chord per character can lose a movement in a ConPTY burst.
    function ble/widget/passport-move {
      # A guard NUL that reaches ble.sh sets the mark (C-@). A click
      # moves the cursor without selecting the intervening text.
      _ble_edit_mark_active=
      __passport_edit_direction=$1
      __passport_edit_distance=0
      _ble_decode_char__hook=ble/widget/passport-move-char
    }
    function ble/widget/passport-move-char {
      local char=$1
      if (( char >= 48 && char <= 57 )); then
        ((__passport_edit_distance = __passport_edit_distance * 10 + char - 48)) || :
        if (( __passport_edit_distance <= 262144 )); then
          _ble_decode_char__hook=ble/widget/passport-move-char
        fi
      elif (( char == 59 )); then
        ble/widget/.forward-char "$((__passport_edit_direction * __passport_edit_distance))" || :
      fi
    }
    for __passport_map in emacs vi_imap vi_nmap; do
      # Repeated modified function keys can split into literal CSI text in ConPTY.
      ble-bind -m "$__passport_map" -f 'C-x C-] C-b' 'passport-move -1'
      ble-bind -m "$__passport_map" -f 'C-x C-] C-f' 'passport-move 1'
      ble-bind -m "$__passport_map" -f 'C-x C-] C-u' kill-backward-logical-line
      ble-bind -m "$__passport_map" -f 'C-x C-] C-k' passport-clear
    done
  else
    for __passport_map in emacs-standard vi-insert vi-command; do
      bind -m "$__passport_map" '"\e[24;6~\e[20;6~":backward-char'
      bind -m "$__passport_map" '"\e[24;6~\e[21;6~":forward-char'
      bind -m "$__passport_map" '"\e[24;6~\e[24;6~":kill-whole-line'
      if [[ $__passport_edit_kind != bash-legacy ]]; then
        bind -m "$__passport_map" -x '"\e[24;6~\e[23;6~":__passport_edit_line'
      fi
    done
  fi
  unset __passport_map
  if [[ $__passport_edit_kind == bash-legacy ]]; then
    # Bash before 4.4 has no PS0. Arm the end marker at the next prompt.
    trap 'if [[ ${__passport_edit_armed-} == 1 ]]; then __passport_edit_armed=; printf "\033]133;C;passport=%s\007" "$__passport_edit_session"; fi' DEBUG
    PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }__passport_edit_armed=1"
  else
    __passport_edit_end=$'\e]133;C;passport='"$1"$'\a'
    [[ ${PS0-} == *"$__passport_edit_end"* ]] || PS0="$__passport_edit_end${PS0-}"
  fi
fi
if [[ $PS2 != *"133;B;passport=$1;"* ]]; then
  PS2+='\[\e]133;B;passport='"$1;editor=$__passport_edit_prompt_kind"'\a\]'
fi
if [[ $PS1 != *"133;B;passport=$1;"* ]]; then
  PS1+='\[\e]133;B;passport='"$1;editor=$__passport_edit_prompt_kind"
  if [[ $__passport_edit_prompt_kind == bash && -n ${__passport_readline_helper-} ]]; then
    PS1+=';;24;readline'
  fi
  PS1+='\a\]'
fi
return "$__passport_edit_status"
