# The Red Well server as a service: `services.red-well.enable = true` on every computer that has books
# or that should help linking voices to texts. The home network can reach it, and Tailscale if this
# computer uses it.
{ package }:
{ config, lib, pkgs, ... }:

let
  cfg = config.services.red-well;
  inherit (lib) mkIf mkOption mkEnableOption types;
  account = config.users.users.${cfg.user};
  tailscale = config.services.tailscale.enable;
  # The second one answers only while `redwell pair` runs.
  ports = [ cfg.port (cfg.port + 1) ];
  state = "${account.home}/.local/state/redwell";
  cache = "${account.home}/.cache/redwell";
  # For both services: they see no more of the computer than they need.
  confined = {
    Restart = "always";
    User = cfg.user;
    Group = account.group;
    UMask = "0077";
    ProtectSystem = "strict";
    ProtectHome = "tmpfs";
    BindPaths = [ state cache ];
    PrivateTmp = true;
    PrivateDevices = true;
    NoNewPrivileges = true;
    CapabilityBoundingSet = "";
    ProtectClock = true;
    ProtectControlGroups = true;
    ProtectHostname = true;
    ProtectKernelLogs = true;
    ProtectKernelModules = true;
    ProtectKernelTunables = true;
    ProtectProc = "invisible";
    RestrictAddressFamilies = [ "AF_INET" "AF_INET6" "AF_NETLINK" "AF_UNIX" ];
    RestrictNamespaces = true;
    RestrictRealtime = true;
    RestrictSUIDSGID = true;
    LockPersonality = true;
    MemoryDenyWriteExecute = true;
    SystemCallArchitectures = "native";
    SystemCallFilter = [ "@system-service" "~@privileged" ];
  };
in
{
  options.services.red-well = {
    enable = mkEnableOption "the Red Well server, which shares a library with paired devices";
    package = mkOption {
      type = types.package;
      default = package pkgs;
      defaultText = "this flake's package";
      description = "The Red Well to run.";
    };
    user = mkOption {
      type = types.str;
      description = "Whose library it is. The server shares this account's places in books and voice-to-text links, and `redwell pair` is run by it.";
    };
    books = mkOption {
      type = types.nonEmptyListOf types.str;
      example = [ "/home/ann/Books" ];
      description = "The folders with the books. The server can read these and no other personal files.";
    };
    port = mkOption {
      type = types.port;
      default = 7390;
      description = "The port it listens on. Pairing uses the next one up.";
    };
    hex = mkOption {
      type = types.nullOr types.package;
      default = null;
      description = "Hex, which listens to the audiobooks so that their voice can be linked to the text. Without it this computer links none, and takes the links other servers make.";
    };
    hexModels = mkOption {
      type = types.str;
      default = "${account.home}/.local/share/hex/models";
      defaultText = "the user's ~/.local/share/hex/models";
      description = "Where Hex keeps its speech models. The server may read them.";
    };
    tailscaleOnly = mkOption {
      type = types.bool;
      default = false;
      description = "Whether to answer over Tailscale only, and not on the home network. Only paired devices get in either way.";
    };
    meetingPoint = mkOption {
      type = types.nullOr types.str;
      default = null;
      example = "wss://p2p.anoma.ly/ws";
      description = "The blood-p2p relay at which paired devices on other networks find this computer, with no port open to the internet. It sees the addresses of both and that they talk, but nothing of what they say. Null keeps to the own networks.";
    };
  };

  config = mkIf cfg.enable {
    assertions = [ {
      assertion = cfg.tailscaleOnly -> tailscale;
      message = "services.red-well.tailscaleOnly needs services.tailscale.enable.";
    } ];

    networking.firewall = {
      interfaces = mkIf cfg.tailscaleOnly { ${config.services.tailscale.interfaceName}.allowedTCPPorts = ports; };
      allowedTCPPorts = mkIf (!cfg.tailscaleOnly) ports;
    };

    # Made beforehand if they are missing, because the service sees no other part of the home folder.
    systemd.tmpfiles.rules =
      map (d: "d ${account.home}/${d} :0755 :${cfg.user} :${account.group} -") [ ".local" ".local/state" ".local/state/redwell" ".cache" ".cache/redwell" ];

    systemd.services.red-well = {
      description = "Red Well server";
      wantedBy = [ "multi-user.target" ];
      after = [ "network.target" ] ++ lib.optional tailscale "tailscaled.service";
      environment.HOME = account.home;
      path = [ pkgs.bash ] ++ lib.optional (cfg.hex != null) cfg.hex;
      serviceConfig = confined // {
        ExecStart = lib.escapeShellArgs ([
          "${cfg.package}/bin/redwell" "serve"
        ] ++ lib.optional cfg.tailscaleOnly "--tailscale"
          ++ lib.optionals (cfg.meetingPoint != null) [ "--relay" cfg.meetingPoint "--far-apart" ] ++ [ "--port" (toString cfg.port) ] ++ cfg.books);
        # Private networks and Tailscale, whatever address this computer gets.
        IPAddressDeny = "any";
        IPAddressAllow = [ "localhost" "10.0.0.0/8" "172.16.0.0/12" "192.168.0.0/16" "169.254.0.0/16" "100.64.0.0/10" ];
        RestartSec = 3;
        # The books and Hex's models may be read, its state and cache written, and nothing else of the
        # home folder is there.
        BindReadOnlyPaths = cfg.books ++ lib.optional (cfg.hex != null) "-${cfg.hexModels}";
        MemoryMax = if cfg.hex != null then "6G" else "2G";
        TasksMax = 512;
      };
    };

    # What brings computers on different networks together may use the internet, which the server may not,
    # and sees no book. All it carries is encrypted from one Red Well to the other.
    systemd.services.red-well-far = mkIf (cfg.meetingPoint != null) {
      description = "Red Well, the way to and from other networks";
      wantedBy = [ "multi-user.target" ];
      bindsTo = [ "red-well.service" ];
      after = [ "red-well.service" "network-online.target" ];
      wants = [ "network-online.target" ];
      environment.HOME = account.home;
      path = [ pkgs.bash ];
      serviceConfig = confined // {
        ExecStart = lib.escapeShellArgs [ "${cfg.package}/bin/redwell" "--far" "door" ];
        RestartSec = 5;
        MemoryMax = "512M";
        TasksMax = 64;
      };
    };
  };
}
