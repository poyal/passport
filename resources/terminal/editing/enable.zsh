[[ -o interactive ]] || return
typeset -g __passport_edit_session="$1"
__passport_edit_line() { LBUFFER=${LBUFFER%"${LBUFFER##*$'\n'}"}; }
__passport_edit_clear() { BUFFER=''; CURSOR=0; }
zle -N __passport_edit_line
zle -N __passport_edit_clear
for __passport_map in emacs viins vicmd; do
  bindkey -M "$__passport_map" $'\e[24;6~\e[20;6~' .backward-char
  bindkey -M "$__passport_map" $'\e[24;6~\e[21;6~' .forward-char
  bindkey -M "$__passport_map" $'\e[24;6~\e[23;6~' __passport_edit_line
  bindkey -M "$__passport_map" $'\e[24;6~\e[24;6~' __passport_edit_clear
done
unset __passport_map
__passport_edit_prompt() {
  if [[ $PROMPT != *"133;B;passport=$__passport_edit_session;"* ]]; then
    PROMPT+="%{"$'\e]133;B;passport='"${__passport_edit_session};editor=zsh"$'\a'"%}"
  fi
}
__passport_edit_finish() { printf '\033]133;C;passport=%s\007' "$__passport_edit_session" > /dev/tty; }
autoload -Uz add-zsh-hook add-zle-hook-widget
add-zsh-hook precmd __passport_edit_prompt
add-zle-hook-widget line-finish __passport_edit_finish
