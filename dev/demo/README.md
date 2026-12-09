# The demo

A second lore server beside the development one, filled with the design's fictional data (Customers, Product and
Engineering; ana, ben, chris, dana, erik and frida at example.com; `report-bot` as a machine account), with two stand-in
sign-in providers, so a person can click through every screen.

    dev/up.sh                                   # the stand-ins the demo's backups use
    DEMO_URL='https://{port}--agent--workspace--user.example.org' dev/demo/up.sh   # builds, starts, fills

`DEMO_URL` is how a browser reaches a port; with a port-forwarding service it is the forwarding address with `{port}` where the port
goes. Without it the demo is on `http://localhost:8500`. The sign-in providers' own addresses must be reachable the same way
(8501 and 8502), because the browser is sent to them; the server reaches them over the docker network.

Sign in as the administrator: `ana@example.com`; as Ben: `ben@example.com` (Customers read & write, Product read). The
password for every stand-in user is in `~/.lore-demo/demo-password`. `maria@gmail.com` signs in at the provider but is not on the list.
`dev/demo/down.sh` stops it (`-v` forgets the stand-in providers' volumes; the data is in `~/.lore-demo/data`).
