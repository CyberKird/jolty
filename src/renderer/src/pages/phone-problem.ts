import type { RemoteProblem } from '@shared/remote'
import { tr } from '@shared/i18n'

/** What is wrong with the address, in words the user can act on. */
export function explain(p: RemoteProblem, port: number): string {
  switch (p.kind) {
    case 'missing':
      return tr("Tailscale nu e instalat pe acest PC. Instalează-l de la tailscale.com, intră în cont, apoi revino aici.")
    case 'off':
      return tr("Tailscale nu e conectat pe PC, așa că telefonul nu poate ajunge aici. Pornește-l și intră în cont: Jolty pune adresa la loc singur.")
    case 'gone':
      return tr("Adresa pentru telefon lipsește din Tailscale. Apasă Repară ca să fie pusă la loc.")
    case 'taken':
      return tr("Tailscale partajează deja altceva pe portul 443 al acestui PC, iar Jolty nu înlocuiește ce ai pus tu. Oprește acea partajare în Tailscale, apoi apasă Repară.")
    case 'public':
      return tr("Adresa e deschisă spre internet prin Tailscale Funnel. Apasă Repară ca să fie din nou doar a dispozitivelor tale.")
    case 'consent':
      return tr("Tailscale Serve nu e activat în contul tău. Activează-l o dată, apoi apasă Repară.")
    case 'unreadable':
      return tr("Tailscale nu a spus ce partajează acum, așa că Jolty nu a schimbat nimic. Apasă Repară peste câteva clipe.")
    case 'port':
      return tr("Serverul pentru telefon nu a pornit: portul {port} e folosit de alt program. Închide-l, apoi apasă Repară.", { port })
    default:
      return tr("Tailscale nu a acceptat adresa: {detail}", { detail: p.detail || '?' })
  }
}
