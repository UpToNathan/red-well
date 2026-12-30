# Red Well server

One computer has the books and runs `redwell serve`; Red Well on your other computers reads and plays
them. They talk to each other directly: nothing goes through anyone else's computer, and there is
nothing to set up on your router.

## Setting it up
    redwell serve [--tailscale | --local] [--port N] [folder ...]

| | Who can reach it |
|---|---|
| (nothing) | your home network, and your Tailscale network if this computer is on one |
| `--tailscale` | your Tailscale network only; waits until it is up |
| `--local` | this computer only, for example through an SSH tunnel |

If this computer has a firewall, it has to let ports 7390 and 7391 in; the NixOS module does that.
Without folders it shares the ones in `library.txt`. `redwell pair` shows a code; on the other computer
`redwell connect HOST CODE` uses it. `redwell devices` lists who was let in, `redwell forget NAME` shuts one
out at once, and `redwell disconnect` makes the other computer forget the server.

Over SSH, with `redwell serve --local` on the server:

    ssh -N -L 7390:localhost:7390 -L 7391:localhost:7391 HOST &
    redwell connect localhost CODE

### As a service on NixOS
The flake has a module, off until you turn it on:

    imports = [ inputs.red-well.nixosModules.default ];
    services.red-well = {
      enable = true;
      user = "ann";
      books = [ "/home/ann/Books" ];
      # tailscaleOnly = true;   # not on the home network
    };

This computer's firewall is opened for it, and only private addresses and Tailscale's are answered. The
service may write Red Well's state folder, read the books, and sees nothing else in the home folder.

## On the other computer
The server's books stand on the shelf with your own; a book that is on both is opened from here. A book's
text is fetched whole when it is opened, its sound a little ahead of where you listen. `D`, in the
book or on the shelf, keeps all of it here, and `D` again removes it; the server's copy is never touched.
Up to 8 GB of other sound stays in the cache, the books heard longest ago go first. Places in books
are exchanged within seconds while a book is open; if a book was read on two computers at once, the later
place counts. Voice-to-text links come from the server; linking itself runs there only.

## What keeps it safe
- **Pairing.** The code is 80 random bits. Both sides turn it into the key of a certificate authority that
  exists only while `redwell pair` runs, so each proves to the other that it knows the code before
  anything is said. It works once, for ten minutes, and five wrong tries end it. It has a port of its
  own; when nobody is pairing, there is nothing there.
- **Afterwards** everything is TLS 1.3. The device trusts one certificate authority: this server's, whose key was
  thrown away when it was made. It sends a random 256-bit token with each request; the server keeps only
  the token's SHA-256.
- **What a device can do.** Read the library's books, and set the place in one. Books are asked for by
  their key, never by a path. Requests are small and limited; the token is checked before a body is read.
- **What to know.** Red Well uses only Blood's own TLS and cryptography. Its authors call these early and
  unaudited, and say not to use them in production. The server listens on private
  IPv4 addresses only, which the internet cannot reach; leave it that way and do not forward its ports.
  Away from home, reach it over Tailscale or SSH. On a laptop that visits other people's networks, serve
  with `--tailscale`. Whoever has a paired computer's files has its token, so `forget` a lost one.

## What is said
JSON and files over HTTPS (HTTP/1.1), always with `Authorization: Bearer TOKEN`:

| | |
|---|---|
| `GET /v1/library` | every book: key, title, author, series, lengths, stamps that change with the files, and the place |
| `GET /v1/book/KEY/PART` | `audio`, `text`, `cover`, `map` (voice-to-text links) or `chapters`; `Range` gives up to 1 MiB at a time |
| `PUT /v1/place/KEY` | where the book was left, and when |
