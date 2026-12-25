# Liest Bash vor einem Skript, wenn BASH_ENV hierher zeigt (bash-runner.test-support.mjs): Beide Ausgaben gehen über
# eine Leitung und kommen so in der Reihenfolge an, in der das Skript sie schreibt. Gilt nur für das Skript selbst, nicht
# für die Programme, die es startet.
unset BASH_ENV
exec 2>&1
