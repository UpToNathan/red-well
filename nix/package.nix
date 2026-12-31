{ pkgs }:

let
  inherit (pkgs) lib stdenv;
  inherit (import ./toolchain.nix { inherit pkgs; }) runtimeLibs cc;
  # The Blood release and its hashes; nix/update-blood.sh moves them.
  pin = lib.importJSON ./blood.json;
  inherit (pin) version;
  arch = { x86_64-linux = "x86_64"; aarch64-linux = "arm64"; }.${stdenv.hostPlatform.system};

  blood = stdenv.mkDerivation {
    pname = "blood";
    inherit version;
    src = pkgs.fetchurl {
      url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-linux-${arch}.tar.gz";
      sha256 = pin.${stdenv.hostPlatform.system};
    };
    sourceRoot = ".";
    nativeBuildInputs = [ pkgs.autoPatchelfHook ];
    dontStrip = true;
    # The compiler looks for its standard library beside itself.
    installPhase = ''
      mkdir -p $out/lib/blood $out/bin
      cp -r blood share std-store LICENSE THIRD-PARTY-NOTICES.md $out/lib/blood
      ln -s $out/lib/blood/blood $out/bin/blood
    '';
  };

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [ ../apps ../pkg ../workspace.blood ../package.lock ];
  };

  # AWS-LC as the Blood project builds it: pkg/secure/package.blood names it for each system.
  awslc = rec {
    target = { x86_64-linux = "linux-x64"; aarch64-linux = "linux-arm64"; }.${stdenv.hostPlatform.system};
    named = builtins.match ".*target: \"${target}\"[^}]*url: \"([^\"]+)\"[^}]*sha256: \"([^\"]+)\".*" (builtins.readFile ../pkg/secure/package.blood);
    sha256 = builtins.elemAt named 1;
    archive = pkgs.fetchurl { url = builtins.head named; inherit sha256; };
  };

  # The packages in package.lock, fetched once. When that file changes, so does this hash. What is
  # another for each system stays out of it.
  packages = stdenv.mkDerivation {
    name = "red-well-blood-packages";
    inherit src;
    nativeBuildInputs = [ blood pkgs.git pkgs.cacert pkgs.curl ];
    buildPhase = ''
      export HOME=$TMPDIR/home
      mkdir -p $HOME
      blood pkg fetch
    '';
    installPhase = ''
      rm -rf $HOME/.cache/blood/v1/pkgs/{git,ffi-symbols,native}
      cp -r $HOME/.cache/blood/v1/pkgs $out
    '';
    dontFixup = true;
    outputHashMode = "recursive";
    outputHash = pin.packages;
  };
in
stdenv.mkDerivation {
  pname = "red-well";
  # Counted in one place, for npm too.
  version = builtins.head (builtins.match ".*version: \"([^\"]+)\".*" (builtins.readFile ../apps/redwell/package.blood));
  inherit src;

  nativeBuildInputs = [ blood pkgs.git pkgs.makeWrapper pkgs.copyDesktopItems ];
  # Named after the window's app id, so desktops match the two.
  desktopItems = [
    (pkgs.makeDesktopItem {
      name = "red-well";
      desktopName = "Red Well";
      comment = "Read ebooks and listen to audiobooks";
      exec = "redwell";
      icon = "red-well";
      categories = [ "Office" "Viewer" ];
      startupWMClass = "red-well";
    })
  ];
  env = {
    BLOOD_CC = "${cc}/bin/clang";
    LIBRARY_PATH = lib.makeLibraryPath runtimeLibs;
  };

  configurePhase = ''
    export HOME=$TMPDIR/home BLOOD_DB=$TMPDIR/db
    mkdir -p $HOME/.cache/blood/v1
    cp -r ${packages} $HOME/.cache/blood/v1/pkgs
    chmod -R u+w $HOME
    native=$HOME/.cache/blood/v1/pkgs/native/${awslc.sha256}
    mkdir -p $native
    tar xzf ${awslc.archive} -C $native --strip-components 1
    echo ${awslc.sha256} > $native/.archive-sha256
  '';
  buildPhase = ''
    blood build apps/redwell -o redwell
    blood build apps/sync -o redwell-sync
  '';
  doCheck = true;
  checkPhase = "blood test pkg/bus pkg/epub pkg/far pkg/layout pkg/library pkg/link pkg/pairing pkg/remote pkg/secure pkg/server pkg/settings pkg/sync pkg/theme pkg/touch pkg/wire";
  installPhase = ''
    runHook preInstall
    install -Dm755 -t $out/bin redwell redwell-sync
    install -Dm644 ${../assets/red-well.svg} $out/share/icons/hicolor/scalable/apps/red-well.svg
    # Pictures are copied into memory the graphics card shares. glibc's choice for large copies, one
    # instruction that goes byte by byte there, can take a second for each; plain loops do not.
    wrapProgram $out/bin/redwell --suffix PATH : ${lib.makeBinPath [ pkgs.fontconfig pkgs.xdg-utils ]} \
      --set-default GLIBC_TUNABLES glibc.cpu.x86_rep_movsb_threshold=0x7fffffffffff:glibc.cpu.x86_rep_stosb_threshold=0x7fffffffffff
    runHook postInstall
  '';

  meta = {
    description = "Reads EPUBs, plays M4B audiobooks, and highlights each word as it is read aloud";
    homepage = "https://github.com/UpToNathan/red-well";
    license = lib.licenses.mit;
    mainProgram = "redwell";
    platforms = [ "x86_64-linux" "aarch64-linux" ];
  };
  passthru = { inherit blood packages; };
}
