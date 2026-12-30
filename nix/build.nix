# Builds from a checkout: `nix-build nix/build.nix`, with the nixpkgs flake.lock names.
{ system ? builtins.currentSystem }:
let
  inherit ((builtins.fromJSON (builtins.readFile ../flake.lock)).nodes.nixpkgs) locked;
  nixpkgs = builtins.fetchTree { inherit (locked) type owner repo rev narHash; };
in
import ./package.nix { pkgs = import nixpkgs { inherit system; }; }
