#!/bin/sh
set -eu

# DevStation installer.
#
#   curl -fsSL https://devstation.online/install.sh | sh
#
# Fetches the standalone binary for this machine. It carries its own runtime,
# so nothing needs to be installed first, which is the whole point of shipping
# it this way rather than only on npm.
#
# POSIX sh on purpose: this runs before anything is installed, and assuming
# bash is how an installer fails on Alpine and on a fresh macOS.
#
# Served by the app at /install.sh (routes/install[.]sh.ts), which fills in the
# repository from src/lib/source-repo.ts, so it always names the same
# repository as every other link.

REPO="${DEVSTATION_REPO:-__SOURCE_REPO__}"
VERSION="${DEVSTATION_VERSION:-latest}"
INSTALL_DIR="${DEVSTATION_INSTALL_DIR:-$HOME/.devstation/bin}"
# Set to a directory or file:// URL to install from a local build instead.
SOURCE="${DEVSTATION_SOURCE:-}"

say() { printf '%s\n' "$*"; }
die() {
  printf 'devstation: %s\n' "$*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || die "this needs $1, which is not installed."
}

detect_target() {
  os=$(uname -s)
  arch=$(uname -m)
  case "$os" in
    Linux) os_part="linux" ;;
    Darwin) os_part="darwin" ;;
    MINGW* | MSYS* | CYGWIN*)
      die "this installer needs a POSIX shell. On Windows, download
devstation-windows-x64.exe from
https://github.com/$REPO/releases/latest and put it on your PATH." ;;
    *) die "unsupported system: $os" ;;
  esac
  case "$arch" in
    x86_64 | amd64) arch_part="x64" ;;
    arm64 | aarch64) arch_part="arm64" ;;
    *) die "unsupported processor: $arch" ;;
  esac
  printf 'devstation-%s-%s' "$os_part" "$arch_part"
}

# Whichever of the two standard tools this machine has. Neither is guaranteed:
# coreutils gives sha256sum, macOS gives shasum.
sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d" " -f1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d" " -f1
  else
    printf ''
  fi
}

# Check the download against the published SHA256SUMS.
#
# Without this the installer trusts whatever the release endpoint hands back,
# which is the weakest link in a `curl | sh` install: the build already
# produces the checksums and nothing was comparing them.
#
# A missing SHA256SUMS is fatal rather than a warning. "Could not verify, so I
# installed it anyway" is a check that exists only to be skipped, and an
# attacker who can replace the binary can remove the sums file just as easily.
verify_checksum() {
  file=$1
  name=$2
  sums_url=$3

  actual=$(sha256_of "$file")
  [ -n "$actual" ] || die "this needs sha256sum or shasum to verify the download."

  curl -fsSL "$sums_url" -o "$tmp/SHA256SUMS" ||
    die "could not download the checksums from $sums_url, so the binary was not verified."

  expected=$(grep " $name\$" "$tmp/SHA256SUMS" | cut -d" " -f1 | head -n1)
  [ -n "$expected" ] || die "no checksum published for $name, so it was not installed."

  if [ "$actual" != "$expected" ]; then
    die "checksum mismatch for $name.
  expected: $expected
  actual:   $actual
The download does not match what was published. Nothing was installed."
  fi
  say "Checksum verified"
}

main() {
  need uname
  target=$(detect_target)
  tmp=$(mktemp -d)
  # Whatever happens next, do not leave a half-downloaded binary behind.
  trap 'rm -rf "$tmp"' EXIT INT TERM

  if [ -n "$SOURCE" ]; then
    say "Installing $target from $SOURCE"
    cp "${SOURCE%/}/$target" "$tmp/devstation" || die "no $target in $SOURCE"
  else
    need curl
    if [ "$VERSION" = "latest" ]; then
      url="https://github.com/$REPO/releases/latest/download/$target"
    else
      url="https://github.com/$REPO/releases/download/$VERSION/$target"
    fi
    say "Downloading $target"
    # -f so a 404 is a failure rather than an HTML page saved as a binary,
    # which is the classic way an installer produces "cannot execute".
    curl -fsSL "$url" -o "$tmp/devstation" ||
      die "could not download $url
No published release was found at https://github.com/$REPO/releases
(the repository must be public and have a release with the $target binary).
Nothing was installed. To install from another repository, set
DEVSTATION_REPO=owner/name; to install a local build, set DEVSTATION_SOURCE."

    verify_checksum "$tmp/devstation" "$target" "${url%/*}/SHA256SUMS"
  fi

  chmod +x "$tmp/devstation"

  # Run it before putting it on the PATH: a binary for the wrong architecture
  # should fail here, with an explanation, not the first time it is used.
  "$tmp/devstation" --version >/dev/null 2>&1 ||
    die "the downloaded binary does not run on this machine."

  mkdir -p "$INSTALL_DIR"
  mv "$tmp/devstation" "$INSTALL_DIR/devstation"

  version=$("$INSTALL_DIR/devstation" --version)
  say ""
  say "Installed $version to $INSTALL_DIR/devstation"

  # Somebody else publishes an unrelated npm package called "devstation" -- a
  # dashboard for dev servers -- and `npm i -g devstation` installs it at
  # /usr/local/bin. If one is already on the PATH it will win, and the symptom
  # is this command printing a box about http://localhost:4000. Said here
  # because the alternative is discovering it later and assuming the install
  # was broken.
  existing=$(command -v devstation 2>/dev/null || true)
  if [ -n "$existing" ] && [ "$existing" != "$INSTALL_DIR/devstation" ]; then
    say ""
    say "Note: a different 'devstation' is already on your PATH:"
    say ""
    say "  $existing"
    say ""
    say "That is an unrelated package of the same name. It will be found first."
    say "Remove it with 'npm uninstall -g devstation', or run this one by its"
    say "full path: $INSTALL_DIR/devstation"
  fi

  case ":$PATH:" in
    *":$INSTALL_DIR:"*)
      say ""
      say "Run: devstation"
      ;;
    *)
      say ""
      say "$INSTALL_DIR is not on your PATH. Add it:"
      say ""
      say "  echo 'export PATH=\"$INSTALL_DIR:\$PATH\"' >> ~/.profile"
      say "  export PATH=\"$INSTALL_DIR:\$PATH\""
      say ""
      say "Then run: devstation"
      ;;
  esac
  say ""
  say "It needs a model key first: ANTHROPIC_API_KEY, or OPENROUTER_API_KEY."
  say "Check with: devstation doctor"
}

main "$@"
