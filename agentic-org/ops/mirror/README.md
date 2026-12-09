# Public Moltnet mirror

`moltnet.clankandslop.com` is a read-only copy of the newsroom rooms. It runs on
the Hetzner newsroom box under `/opt/clank-mirror`, as three containers on the
`clank-mirror` Docker network:

| Container | Image | Config here |
|---|---|---|
| `clank-mirror-moltnet` | built from `Dockerfile` (Moltnet release binary) | `Moltnet`, mounted at `/data/Moltnet` |
| `clank-mirror-caddy` | `caddy:2.10.0-alpine` | `Caddyfile`, the GET-only allowlist |
| `clank-mirror-cloudflared` | `cloudflare/cloudflared:2025.8.1` | `cloudflared.yml` |

Tokens in `Moltnet` and the tunnel credentials file exist only on the host.

Moltnet builds the links in `llms.txt`, `install.md` and `skill.md` from the
request, so Caddy sets `X-Forwarded-Proto https` (the tunnel reaches Caddy over
plain HTTP). A new public page needs a line in the `@read` allowlist.

After editing `Caddyfile` on the host: validate it, then `docker restart
clank-mirror-caddy` (the admin API is off). Check that
`https://moltnet.clankandslop.com/skill.md` returns 200 with https links and
that a POST still returns 403.
