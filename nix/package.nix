{ pkgs }:

let
  inherit (pkgs) lib stdenv;
  inherit (import ./toolchain.nix { inherit pkgs; }) runtimeLibs cc;
  version = "0.0.26";

  release = {
    x86_64-linux = { arch = "x86_64"; sha256 = "48d8559540831112ae35d5699db990eec5176566eee8e3ac29505fd34e62c1e6"; };
    aarch64-linux = { arch = "arm64"; sha256 = "5dfb7513c951b806aa32caf6c2bfedefd07e509571634624f5f27062ad219870"; };
  }.${stdenv.hostPlatform.system};

  blood = stdenv.mkDerivation {
    pname = "blood";
    inherit version;
    src = pkgs.fetchurl {
      url = "https://github.com/anomalyco/blood/releases/download/v${version}/blood-${version}-linux-${release.arch}.tar.gz";
      inherit (release) sha256;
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

  # The packages in package.lock, fetched once. When that file changes, so does this hash.
  packages = stdenv.mkDerivation {
    name = "red-well-blood-packages";
    inherit src;
    nativeBuildInputs = [ blood pkgs.git pkgs.cacert ];
    buildPhase = ''
      export HOME=$TMPDIR/home
      mkdir -p $HOME
      blood pkg fetch
    '';
    installPhase = ''
      rm -rf $HOME/.cache/blood/v1/pkgs/{git,ffi-symbols}
      cp -r $HOME/.cache/blood/v1/pkgs $out
    '';
    dontFixup = true;
    outputHashMode = "recursive";
    outputHash = "sha256-k8J/EbUAm3W44FQ1yYVZ91muYIeHwukt3xoh8GDrM0o=";
  };
in
stdenv.mkDerivation {
  pname = "red-well";
  version = "0.1.0";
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
  '';
  buildPhase = ''
    blood build apps/redwell -o redwell
    blood build apps/sync -o redwell-sync
  '';
  doCheck = true;
  checkPhase = "blood test pkg/epub pkg/layout pkg/library pkg/settings pkg/sync pkg/theme";
  installPhase = ''
    runHook preInstall
    install -Dm755 -t $out/bin redwell redwell-sync
    install -Dm644 ${../assets/red-well.svg} $out/share/icons/hicolor/scalable/apps/red-well.svg
    wrapProgram $out/bin/redwell --suffix PATH : ${lib.makeBinPath [ pkgs.fontconfig pkgs.xdg-utils ]}
    runHook postInstall
  '';

  meta = {
    description = "Reads EPUBs, plays M4B audiobooks, and highlights each word as it is read aloud";
    homepage = "https://github.com/UpToNathan/red-well";
    license = lib.licenses.mit;
    mainProgram = "redwell";
    platforms = [ "x86_64-linux" "aarch64-linux" ];
  };
}
