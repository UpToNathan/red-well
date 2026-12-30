# The C compiler and libraries Blood builds with; shared by devenv.nix and flake.nix.
{ pkgs }:

let
  inherit (pkgs) lib;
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
{ inherit clang runtimeLibs cc; }
