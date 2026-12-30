{ pkgs, lib, config, ... }:

let
  inherit (import ./nix/toolchain.nix { inherit pkgs; }) clang runtimeLibs cc;
in
{
  # Blood itself is NOT installed globally: `install-blood` puts it in ./.blood (gitignored).
  packages = with pkgs; [
    clang
    llvmPackages_23.lld
    pkg-config
    wgpu-native            # v29, required by Blood's Linux UI host
    wayland wayland-scanner libxkbcommon libxcb
    freetype harfbuzz fontconfig   # text shaping/rendering used by Blood's ui host
    libpulseaudio          # audio output shim (pkg/audio, Linux backend)
    vulkan-loader vulkan-tools
    curl gh git
  ];

  env.BLOOD_CC = "${cc}/bin/clang";
  env.LIBRARY_PATH = lib.makeLibraryPath runtimeLibs;
  env.LD_LIBRARY_PATH = lib.makeLibraryPath runtimeLibs + ":/run/opengl-driver/lib";

  enterShell = ''
    export PATH="$DEVENV_ROOT/.blood/bin:$PATH"
    # Blood wants its cache outside the checkout, and one for each checkout.
    export BLOOD_DB="$HOME/.cache/redwell-blood-$(printf %s "$DEVENV_ROOT" | cksum | cut -d' ' -f1)"
    command -v blood >/dev/null 2>&1 && echo "blood $(blood --version 2>/dev/null)" || echo "blood not installed yet: run install-blood"
  '';

  scripts.install-blood.exec = ''
    set -eu
    cd "$DEVENV_ROOT"
    mkdir -p .blood/tmp
    curl -fsSL https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.sh -o .blood/tmp/install.sh
    # reviewed on 2026-12-29, sha256 below; refuse to run if it changed
    echo "29e42b571c5a519500dd65a94a285d20ade25f9a953f78c935f139309b526251  .blood/tmp/install.sh" | sha256sum -c -
    sh .blood/tmp/install.sh --root "$DEVENV_ROOT/.blood" --version "''${BLOOD_VERSION:-${(lib.importJSON ./nix/blood.json).version}}"
  '';
}
