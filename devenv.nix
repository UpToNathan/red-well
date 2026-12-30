{ pkgs, lib, config, ... }:

let
  clang = pkgs.llvmPackages_23.clang;
  runtimeLibs = with pkgs; [
    vulkan-loader wayland libxkbcommon libxcb freetype harfbuzz fontconfig wgpu-native libpulseaudio
    dbus
  ];
  # Blood only lets the packages it compiles read headers from their own folder or from the
  # system roots (/usr/include, or `<clang prefix>/include`). NixOS has no /usr/include, so this
  # is a clang prefix that holds real copies of exactly the headers the ui host and audio shim use.
  headerDirs = map (p: "${lib.getDev p}/include") (with pkgs; [
    wayland libxkbcommon libxcb xorgproto freetype harfbuzz fontconfig wgpu-native libpulseaudio
  ]) ++ [
    "${lib.getDev pkgs.glibc}/include"
    "${lib.getDev pkgs.harfbuzz}/include/harfbuzz"
    "${lib.getDev pkgs.freetype}/include/freetype2"
    "${lib.getDev pkgs.dbus}/include/dbus-1.0"
    "${pkgs.dbus.lib}/lib/dbus-1.0/include"
  ];
  cc = pkgs.runCommand "redwell-cc" { } ''
    mkdir -p $out/bin $out/include $out/lib/clang
    for d in ${lib.concatStringsSep " " headerDirs}; do
      [ -d "$d" ] && cp -rLn --no-preserve=mode "$d"/. $out/include/
    done
    cp -rL --no-preserve=mode "$(${clang}/bin/clang -print-resource-dir)" $out/lib/clang/res
    cat > $out/bin/clang <<EOF
    #!${pkgs.runtimeShell}
    for a in "\$@"; do
      case "\$a" in
        -c|-E|-S|-v|-M|-MM|-fsyntax-only|-\#\#\#|--version|-print-*|-dM)
          exec ${clang.cc}/bin/clang -isystem $out/include -resource-dir=$out/lib/clang/res "\$@" ;;
      esac
    done
    # Linking: the nix wrapper knows the loader and crt files. The library paths go into the
    # program, so it starts from anywhere, not only inside this shell.
    # wgpu looks for the Vulkan loader by name at run time and would not find it on NixOS, so
    # programs that use wgpu load it at start.
    vulkan=
    case "\$*" in *wgpu*) vulkan="-Wl,--no-as-needed -lvulkan" ;; esac
    exec ${clang}/bin/clang "\$@" \$vulkan -Wl,--disable-new-dtags -Wl,-rpath,${lib.makeLibraryPath runtimeLibs}:/run/opengl-driver/lib
    EOF
    sed -i 's/^    //' $out/bin/clang
    chmod +x $out/bin/clang
  '';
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
    sh .blood/tmp/install.sh --root "$DEVENV_ROOT/.blood" --version "''${BLOOD_VERSION:-0.0.26}"
  '';
}
