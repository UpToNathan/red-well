{
  description = "Red Well: read EPUBs, play M4B audiobooks, follow the voice word by word";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }: {
    packages = nixpkgs.lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (system: {
      default = import ./nix/package.nix { pkgs = nixpkgs.legacyPackages.${system}; };
    });
  };
}
