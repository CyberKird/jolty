// Plays the Tailscale command line for tests of the whole app (JOLTY_TEST + JOLTY_TAILSCALE, see src/main/remote-tailscale.ts), so a
// test never touches the real one. FAKE_TS is a json file: {"state","dns","serve","refuse","slow","via"}; what changes something is logged beside it.
const fs = require('fs')
const file = process.env.FAKE_TS
const args = process.argv.slice(2)
const line = args.join(' ')
const s = JSON.parse(fs.readFileSync(file, 'utf8'))
if (line === 'status --json') console.log(JSON.stringify({ BackendState: s.state, Self: { DNSName: s.dns + '.' } }))
else if (line === 'serve status --json') console.log(JSON.stringify(s.serve))
// only asks: which way a device is reached
else if (args[0] === 'ping') console.log(`pong from phone (${args[args.length - 1]}) via ${s.via || 'DERP(fra)'} in 30ms`)
else {
  fs.appendFileSync(file + '.log', line + '\n')
  setTimeout(() => {
    if (s.refuse) {
      console.log(s.refuse)
      process.exit(1)
    }
    s.serve = line.endsWith(' off') ? {} : { TCP: { 443: { HTTPS: true } }, Web: { [`${s.dns}:443`]: { Handlers: { '/': { Proxy: args[args.length - 1] } } } } }
    fs.writeFileSync(file, JSON.stringify(s))
  }, s.slow || 0)
}
