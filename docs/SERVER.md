# Red Well server

A computer with books runs `redwell serve`; Red Well on your other computers reads and plays them. On
one network they talk to each other directly. If you want, they also find each other from anywhere, and
either way there is nothing to set up on your router. There can be as many servers and as many readers as you like, and one computer can
be both: servers keep each other up to date, the apps only show and play.

## Setting it up
    redwell serve [--tailscale | --local] [--anywhere | --relay URL] [--port N] [folder ...]

| | Who can reach it |
|---|---|
| (nothing) | your home network, and your Tailscale network if this computer is on one |
| `--tailscale` | your Tailscale network only; waits until it is up |
| `--local` | this computer only, for example through an SSH tunnel |

`--anywhere` can be added to each of them: see [From anywhere](#from-anywhere).

If this computer has a firewall, it has to let ports 7390 and 7391 in; the NixOS module does that.
Without folders it shares the ones in `library.txt`. `redwell pair` shows a code; on the other computer
`redwell connect HOST CODE` uses it. `redwell devices` lists who was let in, `redwell forget NAME` shuts one
out at once, and `redwell disconnect [NAME]` makes the other computer forget the server.

Two computers that both run a server are paired once, from either side: the one that connects also lets the
other in. A server is known by its key and not by its address, so a pair stays one at home, over
Tailscale, or when an address changes; each keeps the other's names and addresses and tries them in turn.

### From anywhere
With `redwell serve --anywhere`, paired computers reach this one from any network, without Tailscale and
without a port open to the internet. `redwell pair` then shows a line that works wherever the other
computer is: `redwell connect CODE`. Computers that were paired before need nothing new.

It works with [blood-p2p](https://github.com/anomalyco/blood-p2p). Both computers call a meeting point, by default the
public one of its makers, `p2p.anoma.ly`. There they learn each other's addresses and then talk directly.
Where their routers do not allow that, their packets go through the meeting point, more slowly. On
the same network, or over Tailscale, they never need it.

The meeting point sees both computers' internet addresses, when they talk and how much. It cannot read or
change anything: the two exchange their addresses sealed with a key only they have, and what goes through is
Red Well's own encryption from one end to the other. You can also run a meeting point yourself, `p2p-relay` from
blood-p2p, on a computer the internet can reach, and name it with `--relay wss://HOST/ws` here and in
`redwell connect CODE --relay wss://HOST/ws`.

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
      # hex = HEX_PACKAGE;        # Hex, to link voices to texts on this computer
      # tailscaleOnly = true;   # not on the home network
      # meetingPoint = "wss://p2p.anoma.ly/ws";   # from anywhere
    };

This computer's firewall is opened for it, and only private addresses and Tailscale's are answered. The
service may write Red Well's state and cache folders, read the books and Hex's speech models, and sees
nothing else in the home folder. With a meeting point there is a second service, `red-well-far`: it alone uses
the internet, and it sees no books.

## On the other computer
The server's books stand on the shelf with your own; a book that is on both is opened from here. A book's
text is fetched whole when it is opened, its sound a little ahead of where you listen. `D`, in the
book or on the shelf, keeps all of it here, and `D` again removes it; the server's copy is never touched.
Up to 8 GB of other sound stays in the cache, the books heard longest ago go first. Places in books
are exchanged within seconds while a book is open; whichever side moved counts, forwards or backwards, and if
both did, the one that moved last.

## Linking voice to text
This is the servers' work, and happens by itself, one book after the other and at low priority. Opening
a book never starts it. [Hex](https://github.com/anomalyco/hex) does the listening and has to be
installed; a server without it takes the links others make. Paired servers share the work: each says which
book it is at, none takes a book another one is at or has begun, and all end up with all the links.
A server also does books that are only on another one: it fetches the book, links it and drops it again.
A laptop waits while it runs on its battery.

    redwell map                 # how far it is, here and on the other servers
    redwell map next TITLE      # this one first; N in the apps
    redwell map pause           # not on this computer for now
    redwell map resume

Without a wish they go by `~/.config/redwell/sync-order.txt`, an author or the start of a title per line;
a server without one goes by another's. To link books on a single computer, run `redwell serve --local`.

## What keeps it safe
- **Pairing.** The code is 80 random bits. Both sides turn it into the key of a certificate authority that
  exists only while `redwell pair` runs, so each proves to the other that it knows the code before
  anything is said. It works once, for ten minutes, and five wrong tries end it. It has a port of its
  own; when nobody is pairing, there is nothing there.
- **Afterwards** everything is TLS 1.3, and post-quantum only: keys are agreed with X25519MLKEM768 and certificates
  signed with ML-DSA-65, so what someone records today stays closed to the quantum computers of later. Anything
  less is refused, which also goes for a Red Well older than 0.1.3. The device trusts one certificate authority: this server's, whose key was
  thrown away when it was made. It sends a random 256-bit token with each request; the server keeps only
  the token's SHA-256.
- **What a device can do.** Read the library's books, set the place in one, and ask for one to be linked
  next. If it runs a server, it can say where: one server per device, which this computer then reads books,
  places and links from, and never in place of one you connected to yourself. Books are asked for by
  their key, never by a path. Requests are small and limited; the token is checked before a body is read.
- **What to know.** The encryption is [AWS-LC](https://github.com/aws/aws-lc), Amazon's cryptographic library, built by the
  Blood project; `pkg/secure` sets it up. The seal on what goes to a meeting point, and the hashes, are Blood's own,
  which its authors call early and unaudited. The server listens on private
  IPv4 addresses only, which the internet cannot reach; leave it that way and do not forward its ports.
  Away from home, reach it with `--anywhere`, over Tailscale or SSH. On a laptop that visits other people's networks, serve
  with `--tailscale`. Whoever has a paired computer's files has its token, so `forget` a lost one.

## What is said
JSON and files over HTTPS (HTTP/1.1), always with `Authorization: Bearer TOKEN`:

| | |
|---|---|
| `GET /v1/library` | every book: key, title, author, series, lengths, stamps that change with the files, and the place |
| `GET /v1/book/KEY/PART` | `audio`, `text`, `cover` or `chapters`; `Range` gives up to 1 MiB at a time |
| `PUT /v1/place/KEY` | where the book was left, and when |
| `GET /v1/news` | the server's names and addresses, its meeting point and key there, the book it is linking, its order, and how far each book is linked |
| `GET /v1/map/KEY` | a book's voice-to-text links |
| `PUT /v1/ask/KEY` | link this book next |
| `PUT /v1/peer` | the way to a paired computer's own server: addresses, port, authority and a token |
