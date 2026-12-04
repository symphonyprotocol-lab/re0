# Sourced by start.sh and setup.sh: reads one credential from its file.
# Nothing here prints a value.

refuse() {
  echo "re0 storage did not start: $1" >&2
  exit 78
}

# credential NAME MINIMUM: the value, unchanged, or a refusal. RustFS trims
# what it reads, so what it would trim is refused rather than changed. These
# characters also need no escaping in an address.
credential() {
  file="$secrets/$1"
  [ -f "$file" ] && [ ! -L "$file" ] && [ -r "$file" ] || refuse "$1 is missing, not a regular file, or unreadable to this container's user"
  # The x keeps newlines at the end, which $(...) would drop.
  value=$(cat "$file" && printf x) || refuse "$1 cannot be read"
  value=${value%x}
  case "$value" in
    '') refuse "$1 is empty" ;;
    *[!A-Za-z0-9_-]*) refuse "$1 may hold only letters, digits, _ and -, with no line break at the end" ;;
  esac
  # A shell drops NUL bytes: then the sizes differ.
  [ "$(wc -c <"$file")" -eq "${#value}" ] || refuse "$1 may hold only letters, digits, _ and -"
  [ "${#value}" -ge "$2" ] || refuse "$1 needs at least $2 characters"
  [ "${#value}" -le 128 ] || refuse "$1 may have at most 128 characters"
  case "$(printf %s "$value" | tr '[:upper:]' '[:lower:]')" in
    *rustfsadmin* | *minioadmin*) refuse "$1 is a default, or made from one" ;;
  esac
}
